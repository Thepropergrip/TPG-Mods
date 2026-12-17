using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
class UninstallProbe {
 static void Need(bool value,string message){if(!value)throw new Exception(message);}
 static void Put(string path,string value="keep"){Directory.CreateDirectory(Path.GetDirectoryName(path));File.WriteAllText(path,value);}
 static void Cleanup(string saved,string[] roots,string[] files,string folder,bool succeeds){
  var plan=new{saved=saved,roots=roots,files=files,pid=Int32.MaxValue};
  var script=CompanionUninstall.CleanupScript(Convert.ToBase64String(Encoding.UTF8.GetBytes(Engine.Json().Serialize(plan))));
  // Exercise the exact production path/deletion script without opening dialogs.
  script=script.Replace("[Windows.Forms.MessageBox]::Show('Raider Updater Tool uninstalled from all detected Raider installations. Your mod, kneeboards and saved backups were kept.','TPG Raider Updater Tool') | Out-Null","Write-Output 'CLEANUP_PASS'")
   .Replace("[Windows.Forms.MessageBox]::Show('Uninstall could not finish: '+$_.Exception.Message,'TPG Raider Updater Tool') | Out-Null","Write-Output ('CLEANUP_REJECTED: '+$_.Exception.Message)");
  var path=Path.Combine(folder,Guid.NewGuid().ToString("N")+".ps1");File.WriteAllText(path,script,new UTF8Encoding(true));
  using(var process=Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),@"WindowsPowerShell\v1.0\powershell.exe"),"-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "+RaiderSandbox.Quote(path)){UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true})){
   string output=process.StandardOutput.ReadToEnd(),error=process.StandardError.ReadToEnd();Need(process.WaitForExit(20000),"Cleanup timed out");Need(output.Contains(succeeds?"CLEANUP_PASS":"CLEANUP_REJECTED"),"Unexpected cleanup result: "+output+error);
  }
  Need(!File.Exists(path),"Cleanup script did not remove itself");
 }
 static int Main(string[] args){try{
  var folder=Path.GetFullPath(args[0]);Directory.CreateDirectory(folder);var saved=Path.Combine(folder,"Saved Games");
  var roots=new[]{Path.Combine(saved,"DCS","Mods","aircraft","TPG_Raider_Drone"),Path.Combine(saved,"DCS.old","Mods","aircraft","TPG_Raider_Drone")};
  foreach(var root in roots){
   foreach(var name in new[]{"TPG-Raider-Tools.exe","TPG Raider Updater Tool.exe","TPG-Raider-Tools--OldToken_123.exe","TPG-Mod-Updater.exe"})Put(Path.Combine(root,"_TPGUpdater",name),"old binary");
   Put(Path.Combine(root,"TPG Raider Updater Tool (2).exe"),"old binary");Put(Path.Combine(root,"_TPGUpdater","Jobs","task","packed.bin"),"working download");
   Put(Path.Combine(root,"entry.lua"));Put(Path.Combine(root,"bin","Raider.dll"));Put(Path.Combine(root,"KNEEBOARD","custom.png"));Put(Path.Combine(root,"_TPGUpdater","Backups","original.lua"));Put(Path.Combine(root,"_TPGUpdater","mod-backup.txt"));Put(Path.Combine(root,"unrelated.exe"));
  }
  var outside=Path.Combine(saved,"DCS","Mods","aircraft","OtherMod","TPG-Raider-Tools.exe");Put(outside);
  var files=roots.SelectMany(CompanionUninstall.Files).ToArray();Need(files.Length==10,"Did not collect every current/legacy installed tool filename");
  Cleanup(saved,roots,files,folder,true);Need(files.All(path=>!File.Exists(path)),"An installed tool version remains");
  foreach(var root in roots){Need(!Directory.Exists(Path.Combine(root,"_TPGUpdater","Jobs")),"Working downloads remain");foreach(var path in new[]{"entry.lua","bin/Raider.dll","KNEEBOARD/custom.png","_TPGUpdater/Backups/original.lua","_TPGUpdater/mod-backup.txt","unrelated.exe"})Need(File.ReadAllText(Engine.Target(root,path))=="keep","Uninstall changed preserved content");}
  Need(File.ReadAllText(outside)=="keep","Uninstall changed another mod");Cleanup(saved,roots,new[]{outside},folder,false);Need(File.Exists(outside),"Outside helper-like file deleted");Cleanup(saved,new[]{Path.GetDirectoryName(outside)},new[]{outside},folder,false);
  Need(CompanionUninstall.Link(new[]{"tpg-raider://uninstall"})&&!CompanionUninstall.Link(new[]{"tpg-raider://uninstall?path=C:/"}),"Uninstall URI accepts arbitrary parameters");
  Console.WriteLine("PASS: all 10 current/legacy tool copies across two DCS profiles removed; jobs removed; mod/DLL/KB/backups/unrelated files preserved; outside paths rejected; self-cleanup; fixed uninstall URI.");return 0;
 }catch(Exception ex){Console.WriteLine(ex);return 1;}}
}
