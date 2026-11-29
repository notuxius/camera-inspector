Var ResetSettings
Var ResetWifiIdentity
Var ResetSettingsCheckbox
Var ResetWifiIdentityCheckbox
Var DeleteAppData

!define LEGACY_SETTINGS_DIR "$LOCALAPPDATA\Camera Info"

!macro ShowResetOptions title intro
  !insertmacro MUI_HEADER_TEXT "${title}" "Choose what to reset."
  nsDialogs::Create 1018
  Pop $0
  ${IfThen} $0 == error ${|} Abort ${|}

  ${NSD_CreateLabel} 0 0 100% 28u "${intro}"
  Pop $0
  ${NSD_CreateCheckbox} 0 33u 100% 12u "Reset settings"
  Pop $ResetSettingsCheckbox
  ${NSD_SetState} $ResetSettingsCheckbox $ResetSettings
  ${NSD_CreateLabel} 12u 47u 95% 14u "Clears the saved language, theme, and window position."
  Pop $0
  ${NSD_CreateCheckbox} 0 65u 100% 12u "Reset Wi-Fi pairing identity"
  Pop $ResetWifiIdentityCheckbox
  ${NSD_SetState} $ResetWifiIdentityCheckbox $ResetWifiIdentity
  ${NSD_CreateLabel} 12u 79u 95% 24u "Previously paired cameras will need to pair with Camera Inspector again."
  Pop $0
  ${NSD_CreateLabel} 0 109u 100% 12u "Shutter history is kept."
  Pop $0
  nsDialogs::Show
!macroend

!macro SaveResetOptions
  ${NSD_GetState} $ResetSettingsCheckbox $ResetSettings
  ${NSD_GetState} $ResetWifiIdentityCheckbox $ResetWifiIdentity
!macroend

Function InstallOptions
  Call SkipIfPassive
  ${IfThen} $UpdateMode = 1 ${|} Abort ${|}

  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    StrCpy $1 "Setup will update the existing Camera Inspector installation."
  ${Else}
    StrCpy $1 "Setup keeps saved settings and Wi-Fi pairing by default."
  ${EndIf}
  !insertmacro ShowResetOptions "Installation options" "$1"
FunctionEnd

Function InstallOptionsLeave
  !insertmacro SaveResetOptions
FunctionEnd

Function un.UninstallOptions
  Call un.SkipIfPassive
  ${IfThen} $UpdateMode = 1 ${|} Abort ${|}

  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^UninstallBtn)"
  !insertmacro ShowResetOptions "Uninstall Camera Inspector" "Camera Inspector will be removed from:$\r$\n$INSTDIR"
FunctionEnd

Function un.UninstallOptionsLeave
  !insertmacro SaveResetOptions
FunctionEnd

Function SkipInstallDirectoryForUpdate
  Call SkipIfPassive
  ${IfThen} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe" ${|} Abort ${|}
FunctionEnd

!macro DeletePreferences Folder
  Delete "${Folder}\language.txt"
  Delete "${Folder}\theme.txt"
!macroend

!macro ReadResetFlag flag state
  ${GetOptions} $CMDLINE "${flag}" $0
  ${IfNot} ${Errors}
  ${AndIf} $0 == ""
    StrCpy ${state} ${BST_CHECKED}
  ${EndIf}
!macroend

!macro ReadResetFlags
  !insertmacro ReadResetFlag "/CLEARSETTINGS" $ResetSettings
  !insertmacro ReadResetFlag "/CLEARWIFIIDENTITY" $ResetWifiIdentity
!macroend

!macro ResetSelectedData
  ClearErrors
  ; Remove the files that would otherwise be migrated on the next app launch.
  ${If} $ResetSettings = ${BST_CHECKED}
    !insertmacro DeletePreferences "${LEGACY_SETTINGS_DIR}"
    !insertmacro DeletePreferences "$LOCALAPPDATA\${BUNDLEID}"
    Delete "$LOCALAPPDATA\${BUNDLEID}\window.json"
  ${EndIf}
  ${If} $ResetWifiIdentity = ${BST_CHECKED}
    Delete "${LEGACY_SETTINGS_DIR}\wifi-client.txt"
    Delete "$LOCALAPPDATA\${BUNDLEID}\wifi-client.txt"
  ${EndIf}
  ${If} ${Errors}
    IfSilent 0 +2
      !insertmacro WriteErrorToConsole "Could not reset the selected Camera Inspector data.$\n"
    Abort "Could not reset the selected Camera Inspector data. Close the app and try again."
  ${EndIf}
!macroend
