// Keep the header and browser tab on the same version of the artwork.
const iconUrl = document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href ?? "/favicon.svg"

export function BrandIcon() {
  return (
    <img
      src={iconUrl}
      alt="Comfy Web"
      width={36}
      height={36}
      className="size-9 shrink-0 rounded-[25%] ring-1 ring-white/15"
    />
  )
}
