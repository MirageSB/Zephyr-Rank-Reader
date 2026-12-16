' Runs a PowerShell script with no window at all. A scheduled task that starts powershell.exe itself flashes a console window
' every time, even with -WindowStyle Hidden; started through this (wscript.exe has no window), nothing shows.
'   wscript.exe run-hidden.vbs "C:\path\script.ps1" [more arguments, each passed on as it is]
Set sh = CreateObject("WScript.Shell")
If WScript.Arguments.Count = 0 Then WScript.Quit 1
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & WScript.Arguments(0) & """"
For i = 1 To WScript.Arguments.Count - 1
  cmd = cmd & " """ & WScript.Arguments(i) & """"
Next
WScript.Quit sh.Run(cmd, 0, True)
