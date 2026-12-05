' PromptGate Deck: start the server with no console window, and keep it running.
' Used by the Startup and Desktop shortcuts. Any argument (for example --open) is passed on to
' deck\server.js on the first start only.
' If the server dies (crash, killed), it is started again after a short wait. A server that exits
' normally (code 0: it was already running, or it was stopped on purpose) ends this launcher too.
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
cmd = """" & nodeExe & """ """ & server & """"
tries = 0
first = True
Do
  started = Timer
  On Error Resume Next
  If first Then
    rc = sh.Run(cmd & args, 0, True)
  Else
    rc = sh.Run(cmd, 0, True)
  End If
  If Err.Number <> 0 Then rc = 1
  Err.Clear
  On Error GoTo 0
  first = False
  If rc = 0 Then Exit Do
  elapsed = Timer - started
  If elapsed < 0 Then elapsed = elapsed + 86400
  If elapsed > 60 Then tries = 0
  tries = tries + 1
  delay = 3000 * tries
  If delay > 60000 Then delay = 60000
  WScript.Sleep delay
Loop
