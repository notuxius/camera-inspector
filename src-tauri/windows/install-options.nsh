Var FreshInstall
Var FreshInstallCheckbox

Function InstallOptions
  Call SkipIfPassive
  ${IfThen} $UpdateMode = 1 ${|} Abort ${|}

  !insertmacro MUI_HEADER_TEXT "Installation options" "Choose whether to keep your saved settings."
  nsDialogs::Create 1018
  Pop $0
  ${IfThen} $0 == error ${|} Abort ${|}

  ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
    ${NSD_CreateLabel} 0 0 100% 24u "Setup will update the existing Camera Inspector installation."
  ${Else}
    ${NSD_CreateLabel} 0 0 100% 24u "Setup keeps any saved Camera Inspector settings by default."
  ${EndIf}
  Pop $0
  ${NSD_CreateCheckbox} 0 32u 100% 12u "Fresh install (clear saved settings)"
  Pop $FreshInstallCheckbox
  ${NSD_SetState} $FreshInstallCheckbox $FreshInstall
  ${NSD_CreateLabel} 0 53u 100% 30u "Clears the saved language, theme, window position, and Wi-Fi pairing identity. Shutter history is kept."
  Pop $0
  nsDialogs::Show
FunctionEnd

Function InstallOptionsLeave
  ${NSD_GetState} $FreshInstallCheckbox $FreshInstall
FunctionEnd

Function SkipInstallDirectoryForUpdate
  Call SkipIfPassive
  ${IfThen} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe" ${|} Abort ${|}
FunctionEnd

!macro DeletePreferences Folder
  Delete "${Folder}\language.txt"
  Delete "${Folder}\theme.txt"
  Delete "${Folder}\wifi-client.txt"
!macroend

!macro ClearSavedSettings
  ClearErrors
  ; Remove the files that would otherwise be migrated on the next app launch.
  !insertmacro DeletePreferences "$LOCALAPPDATA\Camera Info"
  !insertmacro DeletePreferences "$LOCALAPPDATA\${BUNDLEID}"
  Delete "$LOCALAPPDATA\${BUNDLEID}\window.json"
!macroend
