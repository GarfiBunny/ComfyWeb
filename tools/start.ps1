# Save as UTF-8 with BOM so Windows PowerShell 5.1 reads the Chinese messages.
$ErrorActionPreference = 'Stop'
if ([Console]::IsOutputRedirected -or [Console]::IsErrorRedirected) {
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
}

# PowerShell 5.1 can report en-US for Get-UICulture on a Chinese desktop.
# Prefer the user's Windows display language over the shell's own translation.
$language = $env:APPMODE_LANG
if ($language -notin 'zh', 'en') {
    $preferred = Get-ItemPropertyValue -LiteralPath 'HKCU:\Control Panel\Desktop' -Name PreferredUILanguages -ErrorAction SilentlyContinue
    $language = if ($preferred) { @($preferred)[0] } else { [Globalization.CultureInfo]::InstalledUICulture.Name }
}
$env:APPMODE_LANG = if ($language -match '^zh(-|$)') { 'zh' } else { 'en' }

function Get-LauncherMessage([string]$Chinese, [string]$English) {
    if ($env:APPMODE_LANG -eq 'zh') { return $Chinese }
    return $English
}

$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$runtime = Join-Path $root '.runtime'
$version = '3.14.9'
$package = "python-$version-embed-amd64"
$install = Join-Path $runtime $package
$privatePython = Join-Path $install 'python.exe'

function Get-AppModePythonCandidates {
    if ($env:APPMODE_PYTHON) { $env:APPMODE_PYTHON.Trim('"') }
    $privatePython
    foreach ($name in 'python.exe', 'py.exe') {
        Get-Command $name -CommandType Application -All -ErrorAction SilentlyContinue |
            Where-Object { $_.Source -notmatch '\\WindowsApps\\' } |
            ForEach-Object { $_.Source }
    }

    if ($env:COMFYUI_DIR) {
        $comfy = $env:COMFYUI_DIR.Trim('"')
        "$comfy\.venv\Scripts\python.exe"
        "$comfy\ComfyUI\.venv\Scripts\python.exe"
        foreach ($folder in 'python_embeded', 'python_embedded') {
            "$comfy\$folder\python.exe"
            "$comfy\..\$folder\python.exe"
        }
    }
    foreach ($portable in "$root\ComfyUI_windows_portable", "$root\..\ComfyUI_windows_portable", "$root\..") {
        if ([IO.File]::Exists("$portable\ComfyUI\main.py")) {
            "$portable\python_embeded\python.exe"
            "$portable\python_embedded\python.exe"
        }
    }
}

function Test-AppModePython([string]$exe, [string[]]$options) {
    if (-not [IO.File]::Exists($exe) -or $exe -notlike '*.exe') { return $false }
    try {
        $probe = & $exe @options -I -X utf8 -c 'import sys, ssl; print(int(sys.version_info >= (3, 10)))' 2>$null
        return $LASTEXITCODE -eq 0 -and $probe -eq '1'
    } catch {
        return $false
    }
}

function Receive-AppModePython([string]$url) {
    # Limit stalled requests, not the total time needed on a slow connection.
    $client = [Net.Http.HttpClient]::new()
    $buffer = [byte[]]::new(64KB)
    $body = [IO.MemoryStream]::new()
    $response = $null
    try {
        $client.Timeout = [TimeSpan]::FromSeconds(45)
        $response = $client.GetAsync($url, [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        [void]$response.EnsureSuccessStatusCode()
        $expected = $response.Content.Headers.ContentLength
        $stream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
        $stream.ReadTimeout = 30000
        $timer = [Diagnostics.Stopwatch]::StartNew()
        while (($count = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
            if ($body.Length + $count -gt 24MB) {
                throw (Get-LauncherMessage '下载的 Python 压缩包过大。' 'Python archive exceeds the download size limit.')
            }
            $body.Write($buffer, 0, $count)
            if ($timer.Elapsed.TotalSeconds -ge 15) {
                $mb = [Math]::Round($body.Length / 1MB, 1)
                Write-Host '[Comfy Web]' (Get-LauncherMessage "已下载 Python $mb MB。" "Downloaded $mb MB of Python.")
                $timer.Restart()
            }
        }
        if ($null -ne $expected -and $expected -ne $body.Length) {
            throw (Get-LauncherMessage '下载的文件不完整。' 'The download was incomplete.')
        }
        return ,$body.ToArray()
    } finally {
        if ($response) { $response.Dispose() }
        $body.Dispose()
        $client.Dispose()
    }
}

function Install-AppModePython {
    if ($env:APPMODE_OFFLINE -eq '1') {
        throw (Get-LauncherMessage '已开启离线模式。请将 APPMODE_PYTHON 设为可用的 Python 3.10 或更高版本的路径。' 'Offline mode. Set APPMODE_PYTHON to a working Python 3.10+ executable.')
    }
    if (($env:PROCESSOR_ARCHITEW6432, $env:PROCESSOR_ARCHITECTURE) -notcontains 'AMD64') {
        throw (Get-LauncherMessage '自动安装 Python 需要 Windows x64。请将 APPMODE_PYTHON 设为 Python 3.10 或更高版本的路径。' 'Automatic Python setup requires Windows x64. Set APPMODE_PYTHON to a Python 3.10+ executable.')
    }
    if (Test-Path -LiteralPath $install) {
        throw (Get-LauncherMessage "缓存的 Python 无法运行。请移走 $install 后重试，或设置 APPMODE_PYTHON。" "The cached Python is unusable. Move $install aside and retry, or set APPMODE_PYTHON.")
    }

    # https://www.python.org/downloads/release/python-3149/ (Windows embeddable package, 64-bit)
    $sha256 = '3c01d7cfc666f746a6f064f60fb2156ab0ec464d3d738ab796371a46a9bb24a2'
    $url = "https://www.python.org/ftp/python/$version/$package.zip"
    [void][IO.Directory]::CreateDirectory($runtime)
    $stage = Join-Path $runtime ([guid]::NewGuid().ToString('N'))
    $zip = "$stage.zip"
    try {
        Write-Host '[Comfy Web]' (Get-LauncherMessage "正在从 python.org 下载 Python $version（约 12 MB）…" "Downloading Python $version from python.org (12 MB)...")
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Add-Type -AssemblyName System.Net.Http
        try {
            $bytes = Receive-AppModePython $url
        } catch {
            Write-Host '[Comfy Web]' (Get-LauncherMessage 'Python 下载中断，正在重试一次。' 'Python download interrupted. Retrying once.')
            try {
                $bytes = Receive-AppModePython $url
            } catch {
                $message = Get-LauncherMessage 'Python 下载失败。请重试，或设置 APPMODE_PYTHON 指向 Python 3.10 或更高版本。' 'Python download failed. Retry or set APPMODE_PYTHON to Python 3.10+.'
                throw "$message $($_.Exception.GetBaseException().Message)"
            }
        }
        $hasher = [Security.Cryptography.SHA256]::Create()
        try {
            $hash = $hasher.ComputeHash($bytes)
        } finally {
            $hasher.Dispose()
        }
        if ([BitConverter]::ToString($hash).Replace('-', '') -ne $sha256) {
            throw (Get-LauncherMessage 'Python 下载文件的 SHA-256 校验失败，已停止解压。' 'Python download failed SHA-256 verification. Refusing to extract it.')
        }
        [IO.File]::WriteAllBytes($zip, $bytes)
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [IO.Compression.ZipFile]::ExtractToDirectory($zip, $stage)
        if (-not (Test-AppModePython (Join-Path $stage 'python.exe'))) {
            throw (Get-LauncherMessage '下载的 Python 无法运行。请将 APPMODE_PYTHON 设为可用的 Python 3.10 或更高版本的路径。' 'The downloaded Python could not run. Set APPMODE_PYTHON to a working Python 3.10+ executable.')
        }
        # Publish only the complete, tested interpreter. Never overwrite a previous install.
        if ([IO.Path]::GetDirectoryName($stage) -ne $runtime -or [IO.Path]::GetDirectoryName($install) -ne $runtime) {
            throw (Get-LauncherMessage 'Python 安装路径异常。' 'Unexpected Python installation path.')
        }
        [IO.Directory]::Move($stage, $install)
    } finally {
        Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
        if ([IO.Path]::GetDirectoryName($stage) -eq $runtime -and [IO.Directory]::Exists($stage)) {
            Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

try {
    # Explorer passes an absolute directory as the first argument on drag and drop.
    if ($env:_APPMODE_ARGUMENT) {
        if ([IO.Directory]::Exists($env:_APPMODE_ARGUMENT)) {
            $env:COMFYUI_DIR = (Get-Item -LiteralPath $env:_APPMODE_ARGUMENT -Force).FullName
        } else {
            $env:APPMODE_PORT = $env:_APPMODE_ARGUMENT
        }
    }
    if ($env:_APPMODE_EXTRA_ARG -or ($env:APPMODE_PORT -and
        ($env:APPMODE_PORT -notmatch '^[0-9]{1,5}$' -or [int]$env:APPMODE_PORT -lt 1 -or [int]$env:APPMODE_PORT -gt 65535))) {
        throw (Get-LauncherMessage '请运行 start.bat [端口号 1-65535]，也可将已有的 ComfyUI 文件夹拖到 start.bat 上。' 'Run start.bat [port 1-65535] or drag an existing ComfyUI folder onto start.bat.')
    }

    foreach ($candidate in Get-AppModePythonCandidates) {
        $options = @()
        if ([IO.Path]::GetFileName($candidate) -eq 'py.exe') { $options = @('-3') }
        if (Test-AppModePython $candidate $options) {
            $python = $candidate
            break
        }
        if ($candidate -eq $env:APPMODE_PYTHON) {
            Write-Host '[Comfy Web]' (Get-LauncherMessage 'APPMODE_PYTHON 未指向可用的 Python 3.10 或更高版本，正在尝试其他解释器。' 'APPMODE_PYTHON is not a working Python 3.10+ executable. Trying other interpreters.')
        }
    }
    if (-not $python) {
        Install-AppModePython
        $python = $privatePython
        $options = @()
    }
    Write-Host '[Comfy Web]' (Get-LauncherMessage "使用 Python $python" "Using Python at $python")
    & $python @options -X utf8 -u (Join-Path $root 'launcher.py')
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
        $message = Get-LauncherMessage '启动失败，请查看上方日志。' 'Startup failed. See the message above.'
        [Console]::Error.WriteLine("[Comfy Web] $message")
    }
} catch {
    [Console]::Error.WriteLine("[Comfy Web] $($_.Exception.Message)")
    $exitCode = 1
}
if ($exitCode -ne 0 -and $env:APPMODE_NO_PAUSE -ne '1') {
    Write-Host '[Comfy Web]' (Get-LauncherMessage '按任意键关闭窗口…' 'Press any key to close this window...')
}
exit $exitCode
