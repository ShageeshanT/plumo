<#
  Plumo installer for Windows.

  Install with one line in PowerShell:
    irm https://raw.githubusercontent.com/ShageeshanT/plumo/main/install.ps1 | iex

  What it does:
    1. Downloads the latest Plumo installer from GitHub Releases.
    2. Installs it for your user only. No admin rights are needed.
    3. Puts a Plumo shortcut on your desktop and in the Start menu.
    4. Checks for OpenAI Codex, which connects your ChatGPT plan, and offers to install it.
    5. Starts Plumo.

  Options (set these environment variables before running):
    PLUMO_REPO       GitHub repo to install from (default: ShageeshanT/plumo)
    PLUMO_INSTALLER  Path to a local Plumo setup .exe to use instead of downloading
    PLUMO_NO_CODEX   Set to 1 to skip the Codex check
    PLUMO_NO_LAUNCH  Set to 1 to not start Plumo at the end

  To uninstall: Settings > Apps > Installed apps > Plumo > Uninstall.
#>

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is much faster without the progress bar
    $App = 'Plumo'
    $Repo = if ($env:PLUMO_REPO) { $env:PLUMO_REPO } else { 'ShageeshanT/plumo' }
    $Downloaded = $null

    function Say([string] $Message) { Write-Host "  $Message" }

    function Find-InstalledApp {
        $keys = @(
            'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
            'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
        )
        $entry = Get-ItemProperty $keys -ErrorAction SilentlyContinue |
            Where-Object { $_.DisplayName -eq $App } | Select-Object -First 1
        $folders = @()
        if ($entry -and $entry.InstallLocation) { $folders += $entry.InstallLocation.Trim('"') }
        if ($entry -and $entry.DisplayIcon) {
            $icon = ($entry.DisplayIcon -split ',')[0].Trim('"')
            if ((Test-Path $icon) -and $icon -notmatch 'uninstall') { return $icon }
            $folders += (Split-Path $icon -Parent)
        }
        $folders += (Join-Path $env:LOCALAPPDATA $App), (Join-Path $env:LOCALAPPDATA "Programs\$App")
        foreach ($folder in $folders) {
            if (-not $folder -or -not (Test-Path $folder)) { continue }
            $exe = Get-ChildItem -Path $folder -Filter '*.exe' -File -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -notmatch 'uninstall' } | Select-Object -First 1
            if ($exe) { return $exe.FullName }
        }
        return $null
    }

    try {
        Write-Host ''
        Write-Host "Installing $App" -ForegroundColor Cyan

        if ($env:OS -ne 'Windows_NT') { throw 'This installer is for Windows.' }
        if (-not [Environment]::Is64BitOperatingSystem) { throw "$App needs 64-bit Windows." }
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        } catch { }

        # 1. Get the installer.
        if ($env:PLUMO_INSTALLER) {
            $setup = (Resolve-Path $env:PLUMO_INSTALLER).Path
            Say "Using the local installer $setup"
        } else {
            Say "Finding the latest release of $Repo..."
            $headers = @{ 'User-Agent' = 'plumo-installer'; 'Accept' = 'application/vnd.github+json' }
            $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers $headers
            $asset = $release.assets | Where-Object { $_.name -match '_x64-setup\.exe$' } | Select-Object -First 1
            if (-not $asset) { $asset = $release.assets | Where-Object { $_.name -match 'setup\.exe$' } | Select-Object -First 1 }
            if (-not $asset) { throw "The latest release ($($release.tag_name)) has no Windows installer yet." }
            $setup = Join-Path $env:TEMP $asset.name
            $sizeMb = [math]::Round($asset.size / 1MB, 1)
            Say "Downloading $($asset.name) ($sizeMb MB)..."
            Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $setup -UseBasicParsing
            $Downloaded = $setup
        }

        # 2. Close a running copy, then install silently for this user.
        Get-Process -Name $App -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Say 'Installing...'
        $process = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
        if ($process.ExitCode -ne 0) { throw "The installer stopped with exit code $($process.ExitCode)." }

        $exe = Find-InstalledApp
        if (-not $exe) { throw "The installer finished, but $App.exe wasn't found." }

        # 3. Shortcuts: desktop, and the Start menu if the installer didn't add one.
        $shell = New-Object -ComObject WScript.Shell
        $desktop = [Environment]::GetFolderPath('Desktop')
        $shortcut = $shell.CreateShortcut((Join-Path $desktop "$App.lnk"))
        $shortcut.TargetPath = $exe
        $shortcut.WorkingDirectory = Split-Path $exe -Parent
        $shortcut.IconLocation = "$exe,0"
        $shortcut.Description = 'Turn a folder of spreadsheets into dashboards'
        $shortcut.Save()
        $programs = [Environment]::GetFolderPath('Programs')
        $existing = Get-ChildItem -Path $programs -Filter "$App.lnk" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $existing) {
            $startMenu = $shell.CreateShortcut((Join-Path $programs "$App.lnk"))
            $startMenu.TargetPath = $exe
            $startMenu.WorkingDirectory = Split-Path $exe -Parent
            $startMenu.IconLocation = "$exe,0"
            $startMenu.Save()
        }
        Say 'Added a shortcut to your desktop.'

        # 4. OpenAI Codex connects ChatGPT. It's optional: Claude works with an API key.
        if ($env:PLUMO_NO_CODEX -ne '1') {
            if (Get-Command codex -ErrorAction SilentlyContinue) {
                Say 'OpenAI Codex is installed, so ChatGPT can connect.'
            } else {
                Write-Host ''
                Say 'To use your ChatGPT plan, Plumo needs the free OpenAI Codex CLI.'
                $npm = Get-Command npm -ErrorAction SilentlyContinue
                $interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
                if ($npm -and $interactive) {
                    $answer = Read-Host '  Install it now with npm? [Y/n]'
                    if ($answer -eq '' -or $answer -match '^[Yy]') {
                        & npm install --global @openai/codex
                        if ($LASTEXITCODE -eq 0) { Say 'Codex installed. Sign in with ChatGPT from Plumo > Connections.' }
                        else { Say 'Codex could not be installed. You can try later: npm install -g @openai/codex' }
                    } else {
                        Say 'Skipped. Install it any time with: npm install -g @openai/codex'
                    }
                } elseif ($npm) {
                    Say 'Install it with: npm install -g @openai/codex'
                } else {
                    Say 'Install Node.js from https://nodejs.org, then run: npm install -g @openai/codex'
                    Say 'Or use Claude instead, with an API key from platform.claude.com.'
                }
            }
        }

        # 5. Start it.
        if ($env:PLUMO_NO_LAUNCH -ne '1') { Start-Process -FilePath $exe }
        Write-Host ''
        Write-Host "$App is installed. Open it any time from the desktop shortcut." -ForegroundColor Green
    } catch {
        Write-Host ''
        Write-Host "$App wasn't installed: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host "  If this keeps happening, open an issue at https://github.com/$Repo/issues" -ForegroundColor Red
    } finally {
        if ($Downloaded -and (Test-Path $Downloaded)) { Remove-Item $Downloaded -Force -ErrorAction SilentlyContinue }
    }
}
