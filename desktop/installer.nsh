; ============================================================================
; QuickForge 安装器自定义逻辑（electron-builder NSIS include）
; 行为说明：
;   1) 升级/安装前先做快速预检（目标目录不存在或原生 nsProcess 确认无相关进程
;      直接跳过），命中后再走单次合并 PowerShell 探测；发现主程序时异步触发
;      --quit-for-update，并在单次 PowerShell 会话内完成 15s 细粒度等待 + 强杀。
;   2) 全程写诊断日志到 $TEMP\QuickForge-installer.log（查看：Get-Content）。
;   3) customUnInstallCheck / customUnInstallCheckCurrentUser 钩子：
;      记录旧版本卸载器（uninstallOldVersion）最终退出码 $R0；非 0 时不再中止
;      安装，继续覆盖安装自愈。
; ============================================================================

; --- 诊断日志宏 ------------------------------------------------------------
!macro QF_LOG _MSG
  Push $R1
  Push $R2
  Push $R3
  StrCpy $R3 "${_MSG}"
  System::Call 'kernel32::GetTickCount() i.R1'
  FileOpen $R2 "$TEMP\QuickForge-installer.log" a
  FileSeek $R2 0 END
  FileWrite $R2 "[t=$R1 ms] $R3$\r$\n"
  FileClose $R2
  Pop $R3
  Pop $R2
  Pop $R1
!macroend

; --- 初始化日志（.onInit 中 initMultiUser 之后执行） -----------------------
!macro customInit
  FileOpen $R2 "$TEMP\QuickForge-installer.log" w
  FileSeek $R2 0 END
  FileWrite $R2 "QuickForge installer diagnostic log$\r$\n"
  FileWrite $R2 "Log path: $TEMP\QuickForge-installer.log$\r$\n"
  FileWrite $R2 "==================================================================$\r$\n"
  nsExec::ExecToStack `cmd /c echo %date% %time%`
  Pop $R3
  Pop $R1
  FileWrite $R2 "Started (wall clock): $R1$\r$\n"
  System::Call 'kernel32::GetCurrentProcessId() i.R1'
  FileWrite $R2 "Installer PID: $R1$\r$\n"
  FileWrite $R2 "Product: ${PRODUCT_NAME}, version: ${VERSION}$\r$\n"
  ${If} ${UAC_IsInnerInstance}
    FileWrite $R2 "UAC inner (elevated) instance: yes$\r$\n"
  ${Else}
    FileWrite $R2 "UAC inner (elevated) instance: no$\r$\n"
  ${EndIf}
  FileWrite $R2 "Install mode: $installMode$\r$\n"
  ${If} ${Silent}
    FileWrite $R2 "Silent: yes$\r$\n"
  ${Else}
    FileWrite $R2 "Silent: no$\r$\n"
  ${EndIf}
  FileWrite $R2 "Target dir: $INSTDIR$\r$\n"
  FileWrite $R2 "==================================================================$\r$\n"
  FileClose $R2
  !insertmacro QF_LOG "customInit: diagnostic log initialized"
!macroend

; --- 快速预检：原生 Win32 进程名扫描（< 10ms，避免无进程时冷启动 PowerShell）
; 返回值: 1 = 所有已知相关进程均确认未运行（返回码 603）；0 = 命中或插件异常，需进 PowerShell 精确路径复核。
!macro HAS_ANY_KNOWN_QUICKFORGE_PROCESS _RETURN
  !define _QF_FAST_UID ${__LINE__}
  Push $R2
  StrCpy ${_RETURN} 1

  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R2
  ${if} $R2 != 603
    StrCpy ${_RETURN} 0
    Goto qf_fast_probe_done_${_QF_FAST_UID}
  ${endIf}

  ${nsProcess::FindProcess} "winpty-agent.exe" $R2
  ${if} $R2 != 603
    StrCpy ${_RETURN} 0
    Goto qf_fast_probe_done_${_QF_FAST_UID}
  ${endIf}

  ${nsProcess::FindProcess} "OpenConsole.exe" $R2
  ${if} $R2 != 603
    StrCpy ${_RETURN} 0
    Goto qf_fast_probe_done_${_QF_FAST_UID}
  ${endIf}

  ${nsProcess::FindProcess} "rg.exe" $R2
  ${if} $R2 != 603
    StrCpy ${_RETURN} 0
    Goto qf_fast_probe_done_${_QF_FAST_UID}
  ${endIf}

  ${nsProcess::FindProcess} "qf-agent.exe" $R2
  ${if} $R2 != 603
    StrCpy ${_RETURN} 0
    Goto qf_fast_probe_done_${_QF_FAST_UID}
  ${endIf}

  ${nsProcess::FindProcess} "pagent.exe" $R2
  ${if} $R2 != 603
    StrCpy ${_RETURN} 0
    Goto qf_fast_probe_done_${_QF_FAST_UID}
  ${endIf}

  ${nsProcess::FindProcess} "elevate.exe" $R2
  ${if} $R2 != 603
    StrCpy ${_RETURN} 0
    Goto qf_fast_probe_done_${_QF_FAST_UID}
  ${endIf}

  qf_fast_probe_done_${_QF_FAST_UID}:
  ${nsProcess::Unload}
  Pop $R2
  !undef _QF_FAST_UID
!macroend

; --- 单次合并探测：主程序精确匹配 + 安装目录前缀匹配（排除安装器自身） -----
; 返回值: 0 = 安装目录无进程运行, 2 = 检测到主程序运行, 3 = 仅检测到安装目录子进程。
; 通过进程环境变量传给 PowerShell，避免目录包含单引号/特殊字符引发语法错误或命令注入。
!macro PROBE_QUICKFORGE_PROCESSES _RETURN
  System::Call 'kernel32::GetCurrentProcessId() i.R9'
  System::Call 'kernel32::SetEnvironmentVariable(t "QF_INSTDIR", t "$INSTDIR")'
  System::Call 'kernel32::SetEnvironmentVariable(t "QF_APP_EXE", t "${APP_EXECUTABLE_FILENAME}")'
  nsExec::ExecToStack `"$PowerShellPath" -NoProfile -ExecutionPolicy Bypass -Command "$$installPrefix = ($$env:QF_INSTDIR).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar; $$appPath = Join-Path $$env:QF_INSTDIR $$env:QF_APP_EXE; $$processes = @(Get-CimInstance -ClassName Win32_Process -ErrorAction SilentlyContinue | Where-Object { $$path = $$_.ExecutablePath; $$path -and $$_.ProcessId -ne $R9 -and $$path.StartsWith($$installPrefix, [System.StringComparison]::OrdinalIgnoreCase) }); if ($$processes.Count -eq 0) { exit 0 }; $$hasMain = @($$processes | Where-Object { [string]::Equals($$_.ExecutablePath, $$appPath, [System.StringComparison]::OrdinalIgnoreCase) }).Count -gt 0; Write-Output (($$processes | ForEach-Object { 'pid=' + $$_.ProcessId + ' name=' + $$_.Name + ' path=' + $$_.ExecutablePath }) -join ' ; '); if ($$hasMain) { exit 2 } else { exit 3 }"`
  Pop $R2
  Pop $R3
  ${if} $R3 != ""
    !insertmacro QF_LOG "Install-dir process probe (code=$R2): $R3"
  ${endIf}
  StrCpy ${_RETURN} $R2
!macroend

; --- 单次 PowerShell 会话完成优雅退出等待（15s，每 300ms 复检）+ 最多 10 轮强杀
!macro WAIT_AND_KILL_QUICKFORGE_PROCESSES
  System::Call 'kernel32::GetCurrentProcessId() i.R9'
  System::Call 'kernel32::SetEnvironmentVariable(t "QF_INSTDIR", t "$INSTDIR")'
  nsExec::ExecToStack `"$PowerShellPath" -NoProfile -ExecutionPolicy Bypass -Command "$$installPrefix = ($$env:QF_INSTDIR).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar; function Get-QfProcs { @(Get-CimInstance -ClassName Win32_Process -ErrorAction SilentlyContinue | Where-Object { $$path = $$_.ExecutablePath; $$path -and $$_.ProcessId -ne $R9 -and $$path.StartsWith($$installPrefix, [System.StringComparison]::OrdinalIgnoreCase) }) }; $$sw = [System.Diagnostics.Stopwatch]::StartNew(); $$polls = 0; while ($$true) { $$rem = Get-QfProcs; if ($$rem.Count -eq 0) { Write-Output ('graceful_closed elapsed=' + $$sw.ElapsedMilliseconds + 'ms polls=' + $$polls); exit 0 }; if ($$sw.ElapsedMilliseconds -ge 15000) { break }; $$polls++; Start-Sleep -Milliseconds 300 }; $$killed = @(); $$failed = @(); for ($$round = 1; $$round -le 10; $$round++) { $$rem = Get-QfProcs; if ($$rem.Count -eq 0) { Write-Output ('force_closed rounds=' + ($$round - 1) + ' elapsed=' + $$sw.ElapsedMilliseconds + 'ms killed=[' + ($$killed -join ';') + '] failed=[' + ($$failed -join ';') + ']'); exit 0 }; foreach ($$p in $$rem) { try { Stop-Process -Id $$p.ProcessId -Force -ErrorAction Stop; $$killed += ('pid=' + $$p.ProcessId + ' name=' + $$p.Name) } catch { $$failed += ('pid=' + $$p.ProcessId + ' name=' + $$p.Name + ' err=' + $$_.Exception.Message) } }; Start-Sleep -Milliseconds 300; if ((Get-QfProcs).Count -eq 0) { Write-Output ('force_closed rounds=' + $$round + ' elapsed=' + $$sw.ElapsedMilliseconds + 'ms killed=[' + ($$killed -join ';') + '] failed=[' + ($$failed -join ';') + ']'); exit 0 } }; $$left = Get-QfProcs; Write-Output ('gave_up rounds=10 elapsed=' + $$sw.ElapsedMilliseconds + 'ms remaining=' + $$left.Count + ' failed=[' + ($$failed -join ';') + ']'); exit 1"`
  Pop $R2
  Pop $R3
  !insertmacro QF_LOG "Wait/kill result (code=$R2): $R3"
!macroend

; --- 运行进程检查（模板 CHECK_APP_RUNNING 的自定义实现，无内置弹窗） -------
!macro customCheckAppRunning
  !insertmacro QF_LOG "customCheckAppRunning: start, installDir=$INSTDIR, exe=${APP_EXECUTABLE_FILENAME}"

  ${IfNot} ${FileExists} "$INSTDIR\*.*"
    !insertmacro QF_LOG "Install dir does not exist yet; skipping process check"
    Goto quickforge_processes_closed
  ${EndIf}

  !insertmacro HAS_ANY_KNOWN_QUICKFORGE_PROCESS $R0
  ${if} $R0 != 0
    !insertmacro QF_LOG "Fast pre-check: no known QuickForge-related processes running; skipping PowerShell probe"
    Goto quickforge_processes_closed
  ${endIf}

  !insertmacro PROBE_QUICKFORGE_PROCESSES $R0
  ${if} $R0 == 0
    !insertmacro QF_LOG "Install-dir process probe: none running (exact path prefix check)"
    Goto quickforge_processes_closed
  ${endIf}

  ${if} $R0 == 2
    ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      DetailPrint "Closing ${PRODUCT_NAME}..."
      !insertmacro QF_LOG "Exec --quit-for-update (async trigger; bounded 15s graceful wait follows)"
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit-for-update'
      !insertmacro QF_LOG "--quit-for-update dispatched"
    ${else}
      !insertmacro QF_LOG "App exe not found: $INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${endIf}
  ${else}
    !insertmacro QF_LOG "Non-main install-dir processes detected (probe code=$R0); waiting/closing"
  ${endIf}

  DetailPrint "Waiting for ${PRODUCT_NAME} to close..."
  !insertmacro WAIT_AND_KILL_QUICKFORGE_PROCESSES

  quickforge_processes_closed:
    !insertmacro QF_LOG "customCheckAppRunning: done"
!macroend

; --- 旧版本卸载器结果钩子（SHELL_CONTEXT） ---------------------------------
; 失败不再中止安装：旧卸载器（尤其 --updated 原子移动模式）在 Defender 扫描、
; MAX_PATH 或目录缺失时可能失败，直接改为继续覆盖安装自愈。
!macro customUnInstallCheck
  !insertmacro QF_LOG "handleUninstallResult(SHELL_CONTEXT): old uninstaller exit code = $R0"
  IfErrors 0 +3
  DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  Return

  ${if} $R0 != 0
    !insertmacro QF_LOG "SHELL_CONTEXT uninstall FAILED (code $R0) -> continuing with overwrite install (self-heal); leftover files overwritten by new package, missing dirs restored by fresh install"
    DetailPrint `Old uninstaller failed (code $R0). Continuing with overwrite install...`
  ${else}
    !insertmacro QF_LOG "SHELL_CONTEXT uninstall OK"
  ${endIf}
!macroend

; --- 旧版本卸载器结果钩子（HKEY_CURRENT_USER，per-machine 双通道时使用） ----
!macro customUnInstallCheckCurrentUser
  !insertmacro QF_LOG "handleUninstallResult(HKCU): old uninstaller exit code = $R0"
  IfErrors 0 +3
  DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  Return

  ${if} $R0 != 0
    !insertmacro QF_LOG "HKCU uninstall FAILED (code $R0) -> continuing with overwrite install (self-heal)"
    DetailPrint `Old uninstaller failed (code $R0). Continuing with overwrite install...`
  ${else}
    !insertmacro QF_LOG "HKCU uninstall OK"
  ${endIf}
!macroend
