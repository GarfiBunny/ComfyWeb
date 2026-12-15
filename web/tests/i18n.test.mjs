import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { compileFunction } from "node:vm"
import ts from "typescript"

// Compile once, then run with fresh module state and browser APIs for each test.
function compile(name, ...globals) {
  const file = new URL(`../src/lib/${name}.ts`, import.meta.url)
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  return compileFunction(outputText, ["exports", "require", ...globals], { filename: file.href })
}

const loadLanguage = compile("i18n", "window", "document", "navigator", "localStorage")
const loadMessages = compile("messages")
const key = "appmode:language"

function setup(context, language, storage = new Map()) {
  const window = new EventTarget()
  const document = { documentElement: {} }
  const navigator = { languages: [language], language }
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  }
  const updates = []
  const react = {
    useSyncExternalStore(subscribe, getSnapshot) {
      context.after(subscribe(() => updates.push(getSnapshot())))
      return getSnapshot()
    },
  }
  const i18n = {}
  const messages = {}
  const imports = { react, "./i18n": i18n }
  const require = (name) => imports[name]
  loadLanguage(i18n, require, window, document, navigator, localStorage)
  loadMessages(messages, require)
  const preference = i18n.useLanguage()
  return { i18n, messages, window, document, navigator, storage, updates, preference }
}

test("automatic mode follows the preferred browser language and updates the page", (context) => {
  const { i18n, window, document, navigator, updates, preference } = setup(context, "zh-HK")
  assert.equal(preference, "auto")
  assert.equal(document.documentElement.lang, "zh-CN")
  assert.equal(i18n.t("生成", "Generate"), "生成")

  navigator.languages = ["fr-FR", "zh-HK"]
  window.dispatchEvent(new Event("languagechange"))
  assert.equal(i18n.locale, "en")
  assert.equal(document.documentElement.lang, "en")
  assert.equal(i18n.t("生成", "Generate"), "Generate")
  assert.equal(updates.length, 1)
})

test("manual preferences survive reloads and browser changes until reset to auto", (context) => {
  const { i18n, window, navigator, storage } = setup(context, "zh-CN")
  i18n.setLanguage("en")
  assert.equal(i18n.locale, "en")
  assert.equal(setup(context, "zh-TW", storage).preference, "en")
  navigator.languages = ["zh-HK"]
  window.dispatchEvent(new Event("languagechange"))
  assert.equal(i18n.locale, "en")

  i18n.setLanguage("auto")
  assert.equal(i18n.locale, "zh-CN")
  assert.equal(storage.has(key), false)
  assert.equal(setup(context, "de-DE", storage).i18n.locale, "en")
})

test("a language preference changed in another tab is reflected locally", (context) => {
  const { i18n, window, storage } = setup(context, "en-US")
  storage.set(key, "zh")
  window.dispatchEvent(Object.assign(new Event("storage"), { key }))
  assert.equal(i18n.locale, "zh-CN")
  storage.clear()
  window.dispatchEvent(Object.assign(new Event("storage"), { key: null }))
  assert.equal(i18n.locale, "en")
})

test("switching still works in memory when storage is blocked", (context) => {
  function blocked() {
    throw new Error("Storage disabled")
  }
  const { i18n, preference } = setup(context, "fr-FR", { get: blocked, set: blocked, delete: blocked })
  assert.equal(preference, "auto")
  i18n.setLanguage("zh")
  assert.equal(i18n.locale, "zh-CN")
  i18n.setLanguage("auto")
  assert.equal(i18n.locale, "en")
})

test("only built-in field text is translated and the source remains reusable", (context) => {
  const { i18n, messages } = setup(context, "en-US")
  const workflow = {
    title: "我的工作流",
    subtitle: "自定义说明",
    fields: [
      { key: "width", label: "宽度", type: "int", help: "生成图片的宽度，单位像素。" },
      {
        key: "scene",
        label: "提示词",
        custom_label: true,
        type: "select",
        default: "高度",
        options: [{ value: "高度", label: "随机种子" }],
      },
    ],
  }
  const original = structuredClone(workflow)
  const localized = messages.localizedConfig(workflow)
  assert.deepEqual(localized, {
    ...original,
    fields: [
      { ...original.fields[0], label: "Width", help: "Image width in pixels." },
      original.fields[1],
    ],
  })
  assert.deepEqual(workflow, original)
  i18n.setLanguage("zh")
  assert.deepEqual(messages.localizedConfig(workflow), original)
})

test("site defaults and known errors translate without replacing user text", (context) => {
  const { i18n, messages } = setup(context, "en-GB")
  const site = Object.freeze({
    brand: "画室",
    brand_subtitle: "作品空间",
    eyebrow: "",
    title: "我的画室",
    description: "山水画",
    footer: "仅供个人使用",
  })
  assert.deepEqual(messages.localizeSite(site), { ...site, brand_subtitle: "Gallery" })
  assert.equal(messages.serverMessage("宽度不能小于 64。"), "Width must be at least 64.")
  assert.equal(messages.serverMessage("自定义节点错误"), "自定义节点错误")
  i18n.setLanguage("zh")
  assert.deepEqual(messages.localizeSite(site), site)
  assert.equal(messages.serverMessage("宽度不能小于 64。"), "宽度不能小于 64。")
})
