; ===== AI小说IP孵化平台 · 机器码绑定授权激活（安装界面）=====
; 安装器首个页面：显示本机机器码 + 输入激活码，验证通过才允许继续安装。
; 激活码由管理员用 LicenseGen.exe 根据机器码生成，绑定本机硬件。
; 验证算法与 LicenseGen.exe / verify-license.ps1 一致（HMAC-SHA256 + base32）。
!include nsDialogs.nsh
!include LogicLib.nsh

Var ActPage
Var ActMachineText
Var ActLicenseBox
Var ActCopyBtn
Var ActFontMono   ; Consolas 等宽字体（机器码/激活码）
Var ActPreviousValid
Var ActCurrentMachine

; 必须在安装页面出现前执行，而不是等到写文件时才依赖默认占用检查。
; Unicode 进程检测与关闭由随安装器打包的 PowerShell 助手完成，避免中文进程名代码页问题。
!ifdef BUILD_UNINSTALLER
Function un.EnsureAppClosedBeforeInstall
!else
Function EnsureAppClosedBeforeInstall
!endif
  !ifdef BUILD_UNINSTALLER
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\close-running-app.ps1" -Action Check'
  !else
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\close-running-app.ps1" -Action Check'
  !endif
  Pop $R0
  Pop $R9
  ${If} $R0 != 0
    Return
  ${EndIf}

  ${IfNot} ${Silent}
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON1 "检测到“${PRODUCT_NAME}”正在运行。$\r$\n$\r$\n继续安装需要关闭本软件，未保存的内容可能丢失。是否立即强制关闭并继续安装？" /SD IDYES IDYES ensureCloseForce IDNO ensureCloseCancel
  ${EndIf}

  ensureCloseForce:
  DetailPrint "正在自动关闭运行中的 ${PRODUCT_NAME} 及其子进程…"
  !ifdef BUILD_UNINSTALLER
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\close-running-app.ps1" -Action Close'
  !else
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\close-running-app.ps1" -Action Close'
  !endif
  Pop $R2
  Pop $R3
  StrCpy $R1 0

  ensureCloseVerify:
  Sleep 250
  !ifdef BUILD_UNINSTALLER
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\close-running-app.ps1" -Action Check'
  !else
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\close-running-app.ps1" -Action Check'
  !endif
  Pop $R0
  Pop $R9
  ${If} $R0 != 0
    DetailPrint "${PRODUCT_NAME} 已自动关闭，继续安装。"
    Return
  ${EndIf}
  IntOp $R1 $R1 + 1
  ${If} $R1 < 12
    Goto ensureCloseVerify
  ${EndIf}

  MessageBox MB_RETRYCANCEL|MB_ICONSTOP "安装器未能关闭“${PRODUCT_NAME}”。$\r$\n它可能正以管理员身份运行。请保存内容后，以管理员身份运行本安装包再重试。" /SD IDCANCEL IDRETRY ensureCloseForce IDCANCEL ensureCloseCancel

  ensureCloseCancel:
  Quit
FunctionEnd

; 写入文件前再检查一次，防止用户在安装向导停留期间重新打开软件。
!macro customCheckAppRunning
  !ifdef BUILD_UNINSTALLER
    Call un.EnsureAppClosedBeforeInstall
  !else
    Call EnsureAppClosedBeforeInstall
  !endif
!macroend

!macro customInit
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${BUILD_RESOURCES_DIR}\close-running-app.ps1"
  File "${BUILD_RESOURCES_DIR}\license-tools\get-machine.ps1"
  File "${BUILD_RESOURCES_DIR}\license-tools\verify-license.ps1"
  ; 初始化阶段先询问并关闭，避免出现系统默认的“请手动关闭后重试”。
  Call EnsureAppClosedBeforeInstall
!macroend

; 使用当前机器码重新校验注册表中保留的旧激活码。
; 不能只读取 activated 标记，避免复制注册表后绕过机器绑定。
Function CheckPreviousActivation
  StrCpy $ActPreviousValid "0"
  StrCpy $ActCurrentMachine ""
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\get-machine.ps1"'
  Pop $0
  Pop $ActCurrentMachine
  ${If} $0 != 0
    Return
  ${EndIf}

  ReadRegDWORD $1 HKCU "Software\AI小说IP孵化平台" "activated"
  ReadRegStr $2 HKCU "Software\AI小说IP孵化平台" "license"
  ${If} $1 != 1
    Return
  ${EndIf}
  ${If} $2 == ""
    Return
  ${EndIf}

  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\verify-license.ps1" -machine "$ActCurrentMachine" -key "$2"'
  Pop $3
  Pop $4
  ${If} $3 == 0
    StrCpy $ActPreviousValid "1"
  ${EndIf}
FunctionEnd

Function ActPageCreate
  Call CheckPreviousActivation
  ${If} $ActPreviousValid == "1"
    Abort
  ${EndIf}

  nsDialogs::Create 1018
  Pop $ActPage
  ${If} $ActPage == error
    Abort
  ${EndIf}

  ; 等宽字体（输入框用，显示更整齐）
  CreateFont $ActFontMono "Consolas" 11

  ${NSD_CreateLabel} 0 8u 100% 14u "本机机器码（请复制发给管理员，换取专属激活码）"
  Pop $0
  ${NSD_CreateText} 0 26u 190u 14u ""
  Pop $ActMachineText
  SendMessage $ActMachineText ${WM_SETFONT} $ActFontMono 1
  ${NSD_SetText} $ActMachineText "正在获取机器码…"
  ${If} $ActCurrentMachine != ""
    ${NSD_SetText} $ActMachineText "$ActCurrentMachine"
  ${EndIf}
  ${NSD_CreateButton} 196u 25u 60u 16u "复制机器码"
  Pop $ActCopyBtn
  ${NSD_OnClick} $ActCopyBtn ActCopyMachine

  ${NSD_CreateLabel} 0 46u 100% 14u "激活码（粘贴管理员提供的激活码）"
  Pop $0
  ${NSD_CreateText} 0 64u 190u 14u ""
  Pop $ActLicenseBox
  SendMessage $ActLicenseBox ${WM_SETFONT} $ActFontMono 1

  ${NSD_CreateLabel} 0 84u 100% 30u "激活码与本机硬件（CPU/硬盘/主板）绑定。$\r$\n换电脑安装需重新激活；无激活码无法安装本软件。"
  Pop $0

  nsDialogs::Show
FunctionEnd

Function ActCopyMachine
  ${NSD_GetText} $ActMachineText $0
  ${If} $0 == ""
  ${OrIf} $0 == "正在获取机器码…"
    MessageBox MB_ICONEXCLAMATION|MB_OK "机器码尚未获取完成，请稍候再试。"
    Return
  ${EndIf}
  nsExec::ExecToStack "powershell -NoProfile -Command $\"Set-Clipboard -Value '$0'$\""
  Pop $1
  ${If} $1 == 0
    ; 在当前安装页内反馈成功，不使用会覆盖界面的模态弹框。
    ${NSD_SetText} $ActCopyBtn "已复制 ✓"
  ${Else}
    ${NSD_SetText} $ActCopyBtn "复制机器码"
    MessageBox MB_ICONEXCLAMATION|MB_OK "复制失败，请手动选择机器码复制。"
  ${EndIf}
FunctionEnd

Function ActPageLeave
  ${NSD_GetText} $ActMachineText $0
  ${NSD_GetText} $ActLicenseBox $1
  ${If} $1 == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "请输入激活码后继续安装。"
    Abort
  ${EndIf}
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\verify-license.ps1" -machine "$0" -key "$1"'
  Pop $2
  Pop $3
  ${If} $2 == 0
    ; 授权写入注册表，应用启动时校验
    WriteRegStr HKCU "Software\AI小说IP孵化平台" "license" "$1"
    WriteRegStr HKCU "Software\AI小说IP孵化平台" "machine" "$0"
    WriteRegDWORD HKCU "Software\AI小说IP孵化平台" "activated" "1"
    ; 卸载时保留注册表授权，重装同机免重新激活（先不清理）
  ${ElseIf} $2 == 2
    MessageBox MB_ICONSTOP|MB_OK "该激活码已过期，请联系管理员续期。"
    Abort
  ${Else}
    MessageBox MB_ICONSTOP|MB_OK "激活码无效或与本机不匹配，请检查后重试。$\r$\n（机器码错误、激活码错误或复制不完整都会导致失败）"
    Abort
  ${EndIf}
FunctionEnd

; 激活页面置于安装向导最前（欢迎页之前）
Page custom ActPageCreate ActPageLeave
