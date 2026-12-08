Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")

pasta = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = pasta

logBuild = fso.GetSpecialFolder(2) & "\vigia-build.log"

' Primeira execucao: instala dependencias (mostra janela so dessa vez para acompanhar)
If Not fso.FolderExists(pasta & "\node_modules") Then
  rc = sh.Run("cmd /c npm install && node node_modules\electron\install.js", 1, True)
  If rc <> 0 Then
    MsgBox "Erro ao instalar dependencias (codigo " & rc & ").", 16, "Vigia"
    WScript.Quit rc
  End If
End If

' Compila silenciosamente sem abrir CMD
rc = sh.Run("cmd /c npx electron-vite build > """ & logBuild & """ 2>&1", 0, True)
If rc <> 0 Then
  MsgBox "Erro ao compilar o Vigia (codigo " & rc & ")." & vbCrLf & "O log do build sera aberto agora.", 16, "Vigia"
  sh.Run "notepad.exe """ & logBuild & """", 1, False
  WScript.Quit rc
End If

' Abre o Electron direto (nenhum console fica aberto)
electronExe = pasta & "\node_modules\electron\dist\electron.exe"
sh.Run """" & electronExe & """ .", 1, False
