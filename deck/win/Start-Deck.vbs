' PromptGate Deck: start the server with no console window. Used by the Startup and Desktop shortcuts.
' Any argument (for example --open) is passed on to deck\server.js.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
winDir = fso.GetParentFolderName(WScript.ScriptFullName)
server = fso.GetParentFolderName(winDir) & "\server.js"
nodeExe = "node"
pathFile = winDir & "\node-path.txt"
If fso.FileExists(pathFile) Then
  Set f = fso.OpenTextFile(pathFile, 1)
  If Not f.AtEndOfStream Then
    p = Trim(f.ReadLine)
    If Len(p) > 0 And fso.FileExists(p) Then nodeExe = p
  End If
  f.Close
End If
args = ""
For Each a In WScript.Arguments
  args = args & " " & a
Next
sh.CurrentDirectory = fso.GetParentFolderName(server)
sh.Run """" & nodeExe & """ """ & server & """" & args, 0, False
