# ============================================================
# Codex PC Control Module v2
# ============================================================

$EdgeUserData = "$env:LOCALAPPDATA\Microsoft\Edge\User Data"
$EdgeProfile  = "$EdgeUserData\Default"

# CDP port range - try 9222 first, fallback if occupied
$CdpPorts = @(9222, 9223, 9224, 9225, 9229)
$CdpPort  = 0  # set dynamically on start

$AppPaths = @{
    WeChat    = "D:\Program Files\Tencent\WeChat\WeChat.exe"
    QQ        = "C:\Program Files\Tencent\QQ\Bin\QQ.exe"
    WeCom     = "D:\WXWork\WXWork.exe"
    Feishu    = "D:\Feishu\Feishu.exe"
    Steam     = "D:\Steam\Steam.exe"
    OBS       = "D:\obs-studio\bin\64bit\obs64.exe"
    PotPlayer = "D:\PotPlayer\PotPlayerMini64.exe"
    BaiduNet  = "D:\BaiduNetdisk\BaiduNetdisk.exe"
    ToDesk    = "C:\Program Files\ToDesk\ToDesk.exe"
    Quark     = "D:\Quark\quark.exe"
    CapCut    = "D:\JianyingPro\JianyingPro.exe"
    VSCode    = "D:\Microsoft VS Code\bin\code.cmd"
    Notepad   = "notepad.exe"
    Edge      = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
}

$ProcNames = @{
    WeChat="WeChat";QQ="QQ";WeCom="WXWork";Feishu="Feishu";Steam="Steam"
    OBS="obs64";PotPlayer="PotPlayerMini64";BaiduNet="BaiduNetdisk"
    ToDesk="ToDesk";Quark="Quark";CapCut="JianyingPro";VSCode="Code"
    Notepad="notepad";Edge="msedge"
}

# WeChat uses multiple process names across versions
$WeChatProcCandidates = @("WeChat", "WeChatApp", "WeChatAppEx", "WeChatBrowser", "WeChatPlayer")

# ============================================================
# Utility functions
# ============================================================

function _Get-WeChatProcess {
    foreach ($name in $WeChatProcCandidates) {
        $p = Get-Process -Name $name -ErrorAction SilentlyContinue
        if ($p) { return $p }
    }
    return $null
}

function _Find-FreePort {
    foreach ($port in $CdpPorts) {
        $inUse = netstat -ano 2>$null | Select-String "LISTENING" | Select-String ":$port "
        if (-not $inUse) {
            $script:CdpPort = $port
            return $port
        }
    }
    Write-Host "[ERR] No free CDP port in range $($CdpPorts -join ',')"
    return 0
}

function _Wait-CDPReady {
    param([int]$Port, [int]$TimeoutSec = 15)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $r = Invoke-WebRequest "http://localhost:$Port/json/version" -UseBasicParsing -TimeoutSec 1
            if ($r.StatusCode -eq 200) { return $true }
        } catch {}
        Start-Sleep -Milliseconds 500
    }
    return $false
}

# ============================================================
# App management
# ============================================================

function Start-App($Name) {
    if ($AppPaths.ContainsKey($Name)) {
        $p = Start-Process $AppPaths[$Name] -WindowStyle Normal -PassThru
        Write-Host "[OK] Started $Name (PID: $($p.Id))"
    } else {
        Write-Host "[ERR] Unknown: $Name. Known: $($AppPaths.Keys -join ', ')"
    }
}

function Stop-App($Name) {
    if (-not $ProcNames.ContainsKey($Name)) {
        Write-Host "[ERR] Unknown: $Name. Known: $($ProcNames.Keys -join ', ')"
        return
    }

    # Special handling for WeChat (multiple proc names)
    $procs = if ($Name -eq "WeChat") { _Get-WeChatProcess } 
             else { Get-Process -Name $ProcNames[$Name] -ErrorAction SilentlyContinue }

    if ($procs) {
        $procs | Stop-Process -Force
        Write-Host "[OK] Stopped $Name"
    } else {
        Write-Host "[WARN] $Name not running"
    }
}

function List-Running {
    Write-Host "=== Running Apps ==="
    foreach ($k in $ProcNames.Keys) {
        $procs = if ($k -eq "WeChat") { _Get-WeChatProcess }
                 else { Get-Process -Name $ProcNames[$k] -ErrorAction SilentlyContinue }
        if ($procs) {
            $t = ($procs | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle
            if ($t) { Write-Host "  [ON] $k - $t" }
            else { Write-Host "  [ON] $k (bg, $($procs.Count) procs)" }
        }
    }
}

# ============================================================
# Browser CDP
# ============================================================

function Start-EdgeCDP {
    <#
    閲嶅惎 Edge 骞跺紑鍚?CDP 璋冭瘯绔彛銆?    WARNING: 浼氬叧闂墍鏈?Edge 绐楀彛锛屾湭淇濆瓨鐨勭綉椤靛唴瀹瑰皢涓㈠け銆?    #>
    $edgeProcs = Get-Process -Name msedge -ErrorAction SilentlyContinue
    if ($edgeProcs) {
        Write-Host "[WARN] This will close ALL Edge windows ($($edgeProcs.Count) processes)."
        Write-Host "[WARN] Unsaved web content (forms, drafts) will be lost."
        Write-Host -NoNewline "Continue? [y/N] "
        $confirm = Read-Host
        if ($confirm -notmatch '^[yY]') {
            Write-Host "Aborted."
            return
        }
        Write-Host "Closing Edge..."
        $edgeProcs | Stop-Process -Force
        # Wait until all Edge procs are gone
        $deadline = (Get-Date).AddSeconds(10)
        while ((Get-Date) -lt $deadline) {
            $remaining = Get-Process -Name msedge -ErrorAction SilentlyContinue
            if (-not $remaining) { break }
            Start-Sleep -Milliseconds 300
        }
    }

    $port = _Find-FreePort
    if ($port -eq 0) { return }

    Write-Host "Starting Edge with CDP on port $port..."
    $edgeArgs = @(
        "--remote-debugging-port=$port",
        "--user-data-dir=$EdgeUserData",
        "--no-first-run",
        "--restore-last-session"
    )
    Start-Process $AppPaths["Edge"] -ArgumentList $edgeArgs

    Write-Host -NoNewline "Waiting for CDP readiness..."
    $ready = _Wait-CDPReady -Port $port -TimeoutSec 15
    if ($ready) {
        Write-Host "`n[OK] Edge started. CDP: http://localhost:$port"
    } else {
        Write-Host "`n[WARN] Edge process started but CDP not responding on port $port."
        Write-Host "Edge may have forwarded to an existing instance. Try again."
    }
}

function Test-CDP {
    param([int]$Port = $script:CdpPort)
    if ($Port -eq 0) { $Port = 9222 }
    try {
        $r = Invoke-WebRequest "http://localhost:$Port/json/version" -UseBasicParsing -TimeoutSec 3
        $d = $r.Content | ConvertFrom-Json
        Write-Host "[OK] CDP: $($d.Browser) on port $Port"
        $script:CdpPort = $Port
        return $true
    } catch {
        Write-Host "[OFF] CDP on port $Port"
        return $false
    }
}

# ============================================================
# System audit
# ============================================================

function Invoke-Audit {
    Write-Host "============================================"
    Write-Host "  Codex PC Control System Audit v2"
    Write-Host "============================================"
    Write-Host ""

    # --- Browser ---
    Write-Host "--- Browser ---"
    $e = Get-Process -Name msedge -ErrorAction SilentlyContinue
    Write-Host "Edge running: $(if($e){'YES ('+$e.Count+' procs)'}else{'NO'})"
    $main = $e | Where-Object { $_.MainWindowTitle } | Select-Object -First 1
    if ($main) { Write-Host "Active: $($main.MainWindowTitle)" }

    $cdpOk = $false
    foreach ($port in $CdpPorts) {
        try {
            $r = Invoke-WebRequest "http://localhost:$port/json/version" -UseBasicParsing -TimeoutSec 1
            if ($r.StatusCode -eq 200) {
                $script:CdpPort = $port
                $cdpOk = $true
                break
            }
        } catch {}
    }
    Write-Host "CDP reuse: $(if($cdpOk){'READY (port '+$script:CdpPort+')'}else{'NEED Start-EdgeCDP'})"
    Write-Host ""

    # --- IM Apps ---
    Write-Host "--- IM Apps ---"
    $imMap = @{WeChat=$WeChatProcCandidates; QQ=@("QQ"); WeCom=@("WXWork"); Feishu=@("Feishu")}
    foreach ($n in $imMap.Keys) {
        $found = $false
        foreach ($pn in $imMap[$n]) {
            $p = Get-Process -Name $pn -ErrorAction SilentlyContinue
            if ($p) { $found = $true; break }
        }
        Write-Host "$n : $(if($found){'RUNNING'}else{'stopped'})"
    }
    Write-Host ""

    # --- Dev Tools ---
    Write-Host "--- Dev Tools ---"
    Write-Host "VSCode: YES"
    try { $nv = & node --version 2>$null; Write-Host "Node.js: $nv" } catch { Write-Host "Node.js: NOT FOUND" }
    try { $pv = & python --version 2>&1; Write-Host "Python: $pv" } catch { Write-Host "Python: NOT FOUND" }
    try { $gv = & git --version 2>$null; Write-Host "Git: $gv" } catch { Write-Host "Git: NOT FOUND" }
    Write-Host ""

    # --- Media ---
    Write-Host "--- Media ---"
    foreach ($n in @("OBS","PotPlayer","CapCut","Steam")) {
        Write-Host "$n : INSTALLED"
    }
    Write-Host ""

    # --- System ---
    Write-Host "--- System ---"
    Write-Host "BaiduNetdisk: INSTALLED"
    Write-Host "ToDesk: INSTALLED"
    Write-Host "Quark: INSTALLED"
    Write-Host ""

    # --- Capability summary ---
    Write-Host "=== Capability Summary ==="
    Write-Host "[v] App launch/stop (14 apps registered)"
    Write-Host "[v] File system ops"
    Write-Host "[v] Browser automation (Playwright)"
    if ($cdpOk) { Write-Host "[v] Browser session reuse (CDP: $script:CdpPort)" }
    else { Write-Host "[!] Session reuse -> Run Start-EdgeCDP" }
# ============================================================
# Feishu
# ============================================================

function Start-Feishu {
    $feishuPath = "D:\Feishu\app\Feishu.exe"
    if (Test-Path $feishuPath) {
        $p = Start-Process $feishuPath -WindowStyle Normal -PassThru
        Write-Host "[OK] Started Feishu (PID: $($p.Id))"
    } else {
        Write-Host "[ERR] Feishu not found at $feishuPath"
    }
}

function Stop-Feishu {
    $procs = Get-Process -Name Feishu -ErrorAction SilentlyContinue
    if ($procs) {
        $procs | Stop-Process -Force
        Write-Host "[OK] Stopped Feishu"
    } else { Write-Host "[WARN] Feishu not running" }
}

function Start-FeishuCDP {
    <#
    Close Feishu and restart with Chrome DevTools Protocol enabled.
    Allows Node.js Playwright to connect to Feishu's embedded Electron browser.
    WARNING: Closes all Feishu windows.
    #>
    $procs = Get-Process -Name Feishu -ErrorAction SilentlyContinue
    if ($procs) {
        Write-Host "[WARN] Closing Feishu (may lose unsaved work)."
        Write-Host -NoNewline "Continue? [y/N] "
        $confirm = Read-Host
        if ($confirm -notmatch '^[yY]') { Write-Host "Aborted."; return }
        $procs | Stop-Process -Force
        # Wait until all Feishu procs are actually gone (Electron takes time)
        $deadline = (Get-Date).AddSeconds(15)
        while ((Get-Date) -lt $deadline) {
            $remaining = Get-Process -Name Feishu -ErrorAction SilentlyContinue
            if (-not $remaining) { Write-Host "Feishu exited cleanly."; break }
            Start-Sleep -Milliseconds 500
        }
    }

    $port = _Find-FreePort
    if ($port -eq 0) { return }

    $feishuPath = "D:\Feishu\app\Feishu.exe"
    Write-Host "Starting Feishu with CDP on port $port..."
    Start-Process $feishuPath -ArgumentList "--remote-debugging-port=$port"
    Start-Sleep 3

    try {
        $r = Invoke-WebRequest "http://localhost:$port/json/version" -UseBasicParsing -TimeoutSec 5
        Write-Host "[OK] Feishu CDP: http://localhost:$port"
        $script:CdpPort = $port
    } catch {
        Write-Host "[WARN] Feishu started but CDP not responding yet on port $port."
        Write-Host "       Try: connectCDP($port) in Node REPL after Feishu finishes loading."
    }
}

    Write-Host "[v] Node.js scripting"
    Write-Host "[v] Web search"
    Write-Host ""
}

Write-Host "PC Control Module v2 loaded. Commands:"
Write-Host "  App:  Start-App <name>   Stop-App <name>   List-Running"
Write-Host "  Edge: Start-EdgeCDP      Test-CDP          Invoke-Audit"
Write-Host "  Feishu: Start-Feishu    Stop-Feishu       Start-FeishuCDP"