using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class CompanionUninstall {
  internal static bool Link(string[] args){return args!=null&&args.Length==1&&Regex.IsMatch(args[0],@"^(?i:tpg-raider://uninstall)/?$",RegexOptions.CultureInvariant);}
  internal static bool ToolName(string name){return Regex.IsMatch(name??"",@"^(?:TPG[- ]Raider[- ](?:Tools|Updater(?: Tool)?|Update Tool)(?:--[A-Za-z0-9_-]+| \([0-9]+\))?|TPG-Mod-Updater)\.exe$",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);}
  internal static string MutexName(string root){using(var sha=System.Security.Cryptography.SHA256.Create())return @"Local\TPG-Raider-Tools-"+BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(root).TrimEnd('\\').ToLowerInvariant()))).Replace("-","").Substring(0,24);}
  internal static List<string> Files(string root){
    // Caller validates the Saved Games root. InspectTree refuses redirected paths
    // and shared files before any deletion or permission cleanup is planned.
    RaiderSandbox.CheckTree(root);var files=new List<string>();
    foreach(var folder in new[]{root,Engine.Target(root,CompanionWorker.Tools)})
      if(Directory.Exists(folder))files.AddRange(Directory.GetFiles(folder).Where(path=>ToolName(Path.GetFileName(path))));
    return files;
  }
  internal static void Run(){
    using(var owner=new Form{Text="TPG Raider Updater Tool",Size=new System.Drawing.Size(560,170),StartPosition=FormStartPosition.CenterScreen}){
      var label=new Label{Dock=DockStyle.Fill,Padding=new Padding(22),Text="Checking installed Raider updater tools...",Font=new System.Drawing.Font("Segoe UI",10)};owner.Controls.Add(label);owner.Show();RaiderWindow.Front(owner);Application.DoEvents();
      var saved=RaiderSandbox.SavedGamesPath();var roots=new List<string>();var files=new List<string>();
      foreach(var profile in Directory.GetDirectories(saved,"DCS*")){
        var root=Path.Combine(profile,"Mods","aircraft","TPG_Raider_Drone");if(!Directory.Exists(root))continue;
        try{RaiderSandbox.ValidateRaiderRoot(root);}catch{continue;}
        // An updater folder proves this is one of our installations, even when
        // its old binary was removed manually. No scan outside DCS Raider roots.
        if(!Directory.Exists(Engine.Target(root,CompanionWorker.Tools))&&!Directory.GetFiles(root).Any(p=>ToolName(Path.GetFileName(p))))continue;
        var installed=Files(root);roots.Add(root);files.AddRange(installed);
      }
      if(roots.Count==0){MessageBox.Show(owner,"No installed Raider updater tools were found.",owner.Text);return;}
      if(MessageBox.Show(owner,"Remove the Raider Updater Tool from all "+roots.Count+" Raider installation(s)?\n\nThis removes current and older installed tool copies, connection registration and working files. Your mod, kneeboards and saved backups stay in place.\n\nClose any other updater windows before continuing.",owner.Text,MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
      var locks=new List<Mutex>();
      try{
        foreach(var root in roots){var mutex=new Mutex(false,MutexName(root));bool held=false;try{try{held=mutex.WaitOne(8000);}catch(AbandonedMutexException){held=true;}if(!held)throw new Exception("Another Raider updater is open. Close its window, then uninstall again.");locks.Add(mutex);}finally{if(!held)mutex.Dispose();}}
        label.Text="Removing Raider updater access and connection settings...";Application.DoEvents();
        foreach(var root in roots)RaiderSandbox.RemoveGrant(root);
        using(var key=Registry.CurrentUser.OpenSubKey(@"Software\Classes\tpg-raider\shell\open\command")){
          string registered=key==null?"":Convert.ToString(key.GetValue(""));
          if(files.Any(path=>registered.StartsWith(RaiderSandbox.Quote(path)+" ",StringComparison.OrdinalIgnoreCase))){if(key!=null)key.Close();Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\tpg-raider",false);}
        }
        // The installed EXE can be the running file. A hidden, fixed cleanup
        // script waits for this process to exit, revalidates every path, then
        // deletes only named updater files and each exact _TPGUpdater/Jobs folder.
        var cleanup=Path.Combine(Path.GetTempPath(),"TPG-Raider-Uninstall-"+Guid.NewGuid().ToString("N")+".ps1");
        var payload=new{saved=saved,roots=roots.ToArray(),files=files.ToArray(),pid=Process.GetCurrentProcess().Id};
        string encoded=Convert.ToBase64String(Encoding.UTF8.GetBytes(Engine.Json().Serialize(payload)));
        File.WriteAllText(cleanup,CleanupScript(encoded),new UTF8Encoding(true));
        Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),@"WindowsPowerShell\v1.0\powershell.exe"),"-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "+RaiderSandbox.Quote(cleanup)){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden});
      }finally{foreach(var mutex in locks){mutex.ReleaseMutex();mutex.Dispose();}}
      owner.Close();
    }
  }
  internal static string CleanupScript(string encoded){return @"$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
try {
  $plan=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+encoded+@"')) | ConvertFrom-Json
  Wait-Process -Id $plan.pid -ErrorAction SilentlyContinue
  function Assert-RegularPath([string]$path) {
    $full=[IO.Path]::GetFullPath($path)
    for($item=$full; $item; $item=[IO.Path]::GetDirectoryName($item)) {
      if((Test-Path -LiteralPath $item) -and ((Get-Item -LiteralPath $item -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'Uninstall stopped because a linked path was found.'}
    }
    return $full
  }
  $saved=[IO.Path]::GetFullPath($plan.saved).TrimEnd('\')
  foreach($root in $plan.roots) {
    $full=Assert-RegularPath $root
    if(-not $full.StartsWith($saved+'\',[StringComparison]::OrdinalIgnoreCase) -or $full.Substring($saved.Length) -notmatch '^\DCS(?:[._-][A-Za-z0-9_-]+)?\Mods\aircraft\TPG_Raider_Drone$'.Replace('\','\\')) {throw 'Invalid Raider uninstall location.'}
  }
  foreach($file in $plan.files) {
    $full=Assert-RegularPath $file
    $parent=[IO.Path]::GetDirectoryName($full)
    $allowed=@($plan.roots | Where-Object { $parent -ieq $_ -or $parent -ieq (Join-Path $_ '_TPGUpdater') })
    if($allowed.Count -eq 0 -or [IO.Path]::GetFileName($full) -notmatch '^(?:TPG[- ]Raider[- ](?:Tools|Updater(?: Tool)?|Update Tool)(?:--[A-Za-z0-9_-]+| \([0-9]+\))?|TPG-Mod-Updater)\.exe$') {throw 'Unexpected uninstall file.'}
    if(Test-Path -LiteralPath $full){Remove-Item -LiteralPath $full -Force}
  }
  foreach($root in $plan.roots) {
    $jobs=Assert-RegularPath (Join-Path $root '_TPGUpdater\Jobs')
    if(Test-Path -LiteralPath $jobs){
      if(@(Get-ChildItem -LiteralPath $jobs -Force -Recurse | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count -gt 0){throw 'A linked working folder was found. Uninstall stopped.'}
      Remove-Item -LiteralPath $jobs -Recurse -Force
    }
    $tools=Join-Path $root '_TPGUpdater'
    if((Test-Path -LiteralPath $tools) -and @(Get-ChildItem -LiteralPath $tools -Force).Count -eq 0){Remove-Item -LiteralPath $tools}
  }
  [Windows.Forms.MessageBox]::Show('Raider Updater Tool uninstalled from all detected Raider installations. Your mod, kneeboards and saved backups were kept.','TPG Raider Updater Tool') | Out-Null
} catch {
  [Windows.Forms.MessageBox]::Show('Uninstall could not finish: '+$_.Exception.Message,'TPG Raider Updater Tool') | Out-Null
} finally {
  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
}
";}
}
