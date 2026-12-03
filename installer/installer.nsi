; TradooS Windows installer (NSIS, Unicode). Built by build-installer.sh / makensis.
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
!include "MUI2.nsh"

!define APPNAME "TradooS"
!define VERSION "1.7.5"
!define SRC "..\out\TradooS-win32-x64"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\TradooS"

Name "${APPNAME}"
OutFile "..\dist\TradooS-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\TradooS"
InstallDirRegKey HKCU "Software\TradooS" "InstallDir"
RequestExecutionLevel user
BrandingText "TradooS — the Future is yours"
VIProductVersion "1.7.5.0"
VIAddVersionKey "ProductName" "TradooS"
VIAddVersionKey "FileDescription" "TradooS Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "CompanyName" "TradooS"
VIAddVersionKey "LegalCopyright" "TradooS"

!define MUI_ICON "..\assets\icon.ico"
!define MUI_UNICON "..\assets\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEFINISHPAGE_BITMAP "..\assets\installer-side.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "..\assets\installer-side.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "..\assets\installer-header.bmp"
!define MUI_FINISHPAGE_RUN "$INSTDIR\TradooS.exe"
!define MUI_LANGDLL_ALLLANGUAGES

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Arabic"
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd

Section "TradooS" SecMain
  ; close a running copy before overwriting
  nsExec::Exec 'taskkill /IM TradooS.exe /F'
  SetOutPath "$INSTDIR"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall TradooS.exe"
  CreateDirectory "$SMPROGRAMS\TradooS"
  CreateShortCut "$SMPROGRAMS\TradooS\TradooS.lnk" "$INSTDIR\TradooS.exe" "" "$INSTDIR\resources\icon.ico" 0
  CreateShortCut "$SMPROGRAMS\TradooS\Uninstall TradooS.lnk" "$INSTDIR\Uninstall TradooS.exe" "" "$INSTDIR\resources\icon.ico" 0
  CreateShortCut "$DESKTOP\TradooS.lnk" "$INSTDIR\TradooS.exe" "" "$INSTDIR\resources\icon.ico" 0
  WriteRegStr HKCU "Software\TradooS" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "DisplayName" "TradooS"
  WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REGKEY}" "Publisher" "TradooS"
  WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\resources\icon.ico"
  WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall TradooS.exe"'
  WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM TradooS.exe /F'
  Delete "$DESKTOP\TradooS.lnk"
  RMDir /r "$SMPROGRAMS\TradooS"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${REGKEY}"
  DeleteRegKey HKCU "Software\TradooS"
  ; user data (encrypted vault, layouts) in %APPDATA%\TradooS is kept on purpose.
  ; To erase keys use "Delete all keys" inside the app before uninstalling.
SectionEnd
