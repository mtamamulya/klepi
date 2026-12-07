; Installer Klepi (NSIS). Pasang per-pengguna, tidak butuh hak admin.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"

!define APP "Klepi"
!define VER "1.5.0"
!define EXE "Klepi.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Klepi"
!define DATADIR "id.klepi.planner"

Name "${APP}"
OutFile "Klepi-Setup-${VER}.exe"
InstallDir "$LOCALAPPDATA\Programs\Klepi"
InstallDirRegKey HKCU "Software\Klepi" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "Klepi ${VER}"
VIProductVersion "${VER}.0"
VIAddVersionKey "ProductName" "Klepi"
VIAddVersionKey "FileDescription" "Klepi Setup"
VIAddVersionKey "FileVersion" "${VER}"
VIAddVersionKey "ProductVersion" "${VER}"
VIAddVersionKey "LegalCopyright" "Klepi"

!define MUI_ICON "..\src-tauri\icons\icon.ico"
!define MUI_UNICON "..\src-tauri\icons\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "header.bmp"
!define MUI_ABORTWARNING

!define MUI_WELCOMEPAGE_TITLE "Halo! Aku Klepi."
!define MUI_WELCOMEPAGE_TEXT "Aku akan memasang Klepi, planner kecil untuk jadwal, tugas, target, dan kebiasaanmu, lengkap dengan widget desktop.$\r$\n$\r$\nTidak perlu hak administrator. Klik Lanjut untuk mulai."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_COMPONENTSPAGE_NODESC
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Klepi sudah terpasang!"
!define MUI_FINISHPAGE_TEXT "Klepi ada di Start Menu. Saat jendelanya ditutup, Klepi tetap menunggu di ikon tray (pojok kanan bawah)."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Buka Klepi sekarang"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Indonesian"

Function .onInit
  ; tutup Klepi yang sedang jalan supaya file bisa ditimpa (update)
  nsExec::Exec 'taskkill /IM "${EXE}" /F'
FunctionEnd

Section "Klepi (wajib)" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  File "..\dist\${EXE}"
  File "..\dist\WebView2Loader.dll"
  WriteUninstaller "$INSTDIR\Uninstall Klepi.exe"

  CreateShortCut "$SMPROGRAMS\Klepi.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0

  WriteRegStr HKCU "Software\Klepi" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "Klepi"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VER}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Klepi"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall Klepi.exe"'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" 4500

  ; WebView2 sudah ada di Windows 10/11 modern. Kalau belum ada, tawarkan unduhan resminya.
  ClearErrors
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ${EndIf}
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    MessageBox MB_YESNO|MB_ICONINFORMATION "Klepi butuh Microsoft Edge WebView2 Runtime, dan sepertinya belum ada di komputer ini.$\r$\n$\r$\nBuka halaman unduhan resminya sekarang?" IDNO +2
      ExecShell "open" "https://developer.microsoft.com/microsoft-edge/webview2/#download-section"
  ${EndIf}
SectionEnd

Section "Shortcut di Desktop" SecDesk
  CreateShortCut "$DESKTOP\Klepi.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM "${EXE}" /F'
  Sleep 500
  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\Uninstall Klepi.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\Klepi.lnk"
  Delete "$DESKTOP\Klepi.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Klepi"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Klepi"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\Klepi"
  ; cache WebView2 boleh dibuang
  RMDir /r "$LOCALAPPDATA\${DATADIR}"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Hapus juga semua data Klepi (tugas, jadwal, target)?$\r$\n$\r$\nPilih Tidak kalau kamu mungkin memasangnya lagi nanti." IDNO +2
    RMDir /r "$APPDATA\${DATADIR}"
SectionEnd
