; Override Tauri's CheckIfAppIsRunning so install does not depend on
; nsis_tauri_utils.dll (LoadLibrary failures show "Could not load …dll" and
; falsely claim the app is running with an unreplaced {{product_name}} string).

!macroundef CheckIfAppIsRunning
!macro CheckIfAppIsRunning executableName productName
  !define UniqueID ${__LINE__}

  ; tasklist + find: exit 0 only when the process image is listed
  nsExec::ExecToStack 'cmd /C tasklist /FI "IMAGENAME eq ${executableName}" /NH 2>nul | find /I "${executableName}" >nul'
  Pop $R0 ; exit code
  Pop $R9 ; discarded stdout

  ${If} $R0 == 0
    IfSilent kill_${UniqueID} 0
    ${IfThen} $PassiveMode != 1 ${|} MessageBox MB_OKCANCEL "$(appRunningOkKill)" IDOK kill_${UniqueID} IDCANCEL cancel_${UniqueID} ${|}
    kill_${UniqueID}:
      nsExec::ExecToStack 'cmd /C taskkill /F /IM "${executableName}" >nul 2>nul'
      Pop $R0
      Pop $R9
      Sleep 500
      ; Re-check; if still running, abort with guidance
      nsExec::ExecToStack 'cmd /C tasklist /FI "IMAGENAME eq ${executableName}" /NH 2>nul | find /I "${executableName}" >nul'
      Pop $R0
      Pop $R9
      ${If} $R0 == 0
        IfSilent silent_${UniqueID} ui_${UniqueID}
        silent_${UniqueID}:
          System::Call 'kernel32::AttachConsole(i -1)i.r0'
          ${If} $0 != 0
            System::Call 'kernel32::GetStdHandle(i -11)i.r0'
            System::call 'kernel32::SetConsoleTextAttribute(i r0, i 0x0004)'
            FileWrite $0 "$(appRunning)$\n"
          ${EndIf}
          Abort
        ui_${UniqueID}:
          Abort "$(failedToKillApp)"
      ${EndIf}
      Goto app_check_done_${UniqueID}
    cancel_${UniqueID}:
      Abort "$(appRunning)"
  ${EndIf}

  app_check_done_${UniqueID}:
    !undef UniqueID
!macroend

; After files + default shortcuts are written: recreate .lnk files so Explorer
; picks up the new exe icon (in-place updates leave cached shortcut icons).
!macro NSIS_HOOK_POSTINSTALL
  SetShellVarContext current

  ${If} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    Delete "$DESKTOP\${PRODUCTNAME}.lnk"
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}

  !if "${STARTMENUFOLDER}" != ""
    ${If} ${FileExists} "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
      CreateDirectory "$SMPROGRAMS\$AppStartMenuFolder"
      CreateShortcut "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
    ${EndIf}
  !else
    ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
      CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
      !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    ${EndIf}
  !endif

  ; Drop leftovers from older all-users installs (old icon + old path).
  SetShellVarContext all
  Delete "$DESKTOP\${PRODUCTNAME}.lnk"
  Delete "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  SetShellVarContext current

  ; SHCNE_UPDATEITEM on the exe, then SHCNE_ASSOCCHANGED flush
  System::Call 'shell32::SHChangeNotify(i 0x00002000, i 0x0005, w "$INSTDIR\${MAINBINARYNAME}.exe", i 0)'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
