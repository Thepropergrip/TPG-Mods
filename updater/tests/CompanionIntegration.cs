using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32;
class CompanionIntegration {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool CreateHardLink(string link,string existing,IntPtr security);
 static string root,exe,profile,local;static Manifest manifest;
 static void Need(bool value,string message){if(!value)throw new Exception(message);}
 static CompanionReport Worker(string mode,string command){
  int code=RaiderSandbox.RunTest(root,exe,new[]{"--worker",local,mode,command},profile);
  var path=Engine.Target(CompanionWorker.JobPath(root,local),"result.json");
  Need(File.Exists(path),"Worker did not produce a result. Exit "+code);
  var report=Engine.Json().Deserialize<CompanionReport>(File.ReadAllText(path));
  Need(code==0,"Worker failed: "+report.message+" ("+code+")");return report;
 }
 static void Bytes(FileEntry f,string archive,string target){
  using(var source=File.OpenRead(archive)){source.Position=f.offset;var bytes=new byte[(int)f.compressedSize];int read=0,count;while(read<bytes.Length&&(count=source.Read(bytes,read,bytes.Length-read))>0)read+=count;Need(read==bytes.Length,"Short fixture entry");using(var stream=new MemoryStream(bytes))Engine.Decode(stream,f,target);}
 }
 static void Pack(string mode,string command,CompanionReport scan,string archive){
  var managed=CompanionWorker.Managed(manifest,mode);var job=CompanionWorker.JobPath(root,local);Directory.CreateDirectory(Engine.Target(job,"packed"));
  foreach(var f in CompanionWorker.Selected(manifest,mode,command,scan)){
   int index=Array.FindIndex(managed,p=>p.path==f.path);using(var source=File.OpenRead(archive)){source.Position=f.offset;var bytes=new byte[(int)f.compressedSize];int read=0,count;while(read<bytes.Length&&(count=source.Read(bytes,read,bytes.Length-read))>0)read+=count;Need(read==bytes.Length,"Short packed fixture");File.WriteAllBytes(Engine.Target(job,"packed/"+index+".bin"),bytes);}
  }
 }
 static int Main(string[] args){
  AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
  AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
  profile="TPG.Raider.Integration."+Guid.NewGuid().ToString("N");
  try{
   root=Path.GetFullPath(args[0]);Directory.CreateDirectory(root);Directory.CreateDirectory(Engine.Target(root,CompanionWorker.Tools));
   manifest=Engine.Verify(File.ReadAllText(args[2]));local=Guid.NewGuid().ToString("N");var job=CompanionWorker.JobPath(root,local);Directory.CreateDirectory(job);File.Copy(args[2],Engine.Target(job,"manifest.json"));
   foreach(var f in manifest.files.Where(f=>!CompanionWorker.Kneeboard(f.path)))Bytes(f,args[3],Engine.Target(root,f.path));
   var linkedEntry=manifest.files.First(f=>f.path!="entry.lua"&&f.path.EndsWith(".lua"));
   var linkedPath=Engine.Target(root,linkedEntry.path);string outside=Path.Combine(Path.GetDirectoryName(root),"shared-source.lua");File.Copy(linkedPath,outside);string outsideHash=Engine.Hash(outside),outsideAcl=File.GetAccessControl(outside).GetSecurityDescriptorSddlForm(System.Security.AccessControl.AccessControlSections.Access);File.Delete(linkedPath);Need(CreateHardLink(linkedPath,outside,IntPtr.Zero),"Could not create linked fixture");
   exe=CompanionSetup.PrepareAndCopy(root,args[1],null);Need(Engine.Hash(exe)==Engine.Hash(args[1]),"Setup did not copy the actual production EXE");
   string registration=@"Software\TPG\PortalSelfTests\"+Guid.NewGuid().ToString("N");
   try{using(var key=Registry.CurrentUser.CreateSubKey(registration)){CompanionSetup.Register(key,exe);using(var command=key.OpenSubKey(@"shell\open\command"))Need(Convert.ToString(command.GetValue(""))==RaiderSandbox.Quote(exe)+" \"%1\"","Launch registration was not quoted correctly");}}finally{Registry.CurrentUser.DeleteSubKeyTree(registration,false);}
   string ticket=new string('T',43);Need(RaiderLaunchLink.Ticket(new[]{"tpg-raider://start?ticket="+ticket},exe)==ticket,"Installed-tool handoff lost its one-use ticket");
   string entry=Engine.Target(root,"entry.lua");File.WriteAllText(entry,File.ReadAllText(entry).Replace(manifest.version,"0.49.15"));
   var lua=manifest.files.First(f=>f.path!="entry.lua"&&f.path.EndsWith(".lua"));File.WriteAllText(Engine.Target(root,lua.path),"broken lua");
   var protectedPath=Engine.Target(root,lua.path);var protectedAcl=File.GetAccessControl(protectedPath);protectedAcl.SetSecurityDescriptorSddlForm("D:P(A;;FA;;;OW)(A;;FA;;;SY)(A;;FA;;;BA)",System.Security.AccessControl.AccessControlSections.Access);File.SetAccessControl(protectedPath,protectedAcl);
   Need(File.GetAccessControl(protectedPath).AreAccessRulesProtected,"Protected-permission fixture was not applied");
   File.SetAttributes(protectedPath,File.GetAttributes(protectedPath)|FileAttributes.ReadOnly);
   var protectedFolder=Path.GetDirectoryName(protectedPath);var folderAcl=Directory.GetAccessControl(protectedFolder);folderAcl.SetSecurityDescriptorSddlForm("D:P(A;;FA;;;OW)(A;;FA;;;SY)(A;;FA;;;BA)",System.Security.AccessControl.AccessControlSections.Access);Directory.SetAccessControl(protectedFolder,folderAcl);
   var absent=manifest.files.Last(f=>f.path!="entry.lua"&&f.path.EndsWith(".lua"));File.Delete(Engine.Target(root,absent.path));
   var kb=CompanionWorker.Managed(manifest,"kneeboard");Directory.CreateDirectory(Engine.Target(root,"KNEEBOARD"));File.WriteAllText(Engine.Target(root,kb[0].path),"personal existing page");File.WriteAllText(Engine.Target(root,"KNEEBOARD/custom.png"),"custom page");
   var rootAcl=Directory.GetAccessControl(root);rootAcl.SetAccessRuleProtection(true,true);Directory.SetAccessControl(root,rootAcl);
   var scan=Worker("mod","analyze");Need(scan.installedVersion=="0.49.15","Installed version not read from Lua");Need(scan.rows.Count(r=>r.status=="safety")==29,"All 29 DLLs must be selected for version safety");Need(scan.rows.Any(r=>r.status=="changed")&&scan.rows.Any(r=>r.status=="missing"),"Non-DLL scan missed changed/missing files");Need(!scan.rows.Any(r=>CompanionWorker.Kneeboard(r.path)),"Mod scan touched KB");
   Pack("mod","apply",scan,args[3]);var done=Worker("mod","apply");Need(done.stage=="complete","Mod apply failed");foreach(var f in manifest.files.Where(f=>!CompanionWorker.Kneeboard(f.path)))Need(Engine.Hash(Engine.Target(root,f.path))==f.sha256,"File mismatch: "+f.path);Need(File.ReadAllText(Engine.Target(root,kb[0].path))=="personal existing page","Mod update changed kneeboard");
   var kbscan=Worker("kneeboard","analyze");Need(kbscan.rows.Count(r=>r.status=="missing")==kb.Length-1,"Kneeboard names not checked");Pack("kneeboard","add",kbscan,args[4]);Worker("kneeboard","add");Need(File.ReadAllText(Engine.Target(root,kb[0].path))=="personal existing page","Add overwrote existing page");Need(File.ReadAllText(Engine.Target(root,"KNEEBOARD/custom.png"))=="custom page","Custom page changed");
   Worker("kneeboard","restore");Need(kb.Skip(1).All(f=>!File.Exists(Engine.Target(root,f.path))),"KB restore did not remove new pages");
   kbscan=Worker("kneeboard","analyze");Pack("kneeboard","overwrite",kbscan,args[4]);Worker("kneeboard","overwrite");foreach(var f in kb)Need(Engine.Hash(Engine.Target(root,f.path))==f.sha256,"Overwrite did not match current page");Need(File.ReadAllText(Engine.Target(root,"KNEEBOARD/custom.png"))=="custom page","Overwrite removed custom page");
   Worker("mod","restore");Need(File.ReadAllText(entry).Contains("0.49.15"),"Mod restore failed");Need(File.ReadAllText(Engine.Target(root,lua.path))=="broken lua","Restore lost original Lua");
   Need(Engine.Hash(outside)==outsideHash&&File.GetAccessControl(outside).GetSecurityDescriptorSddlForm(System.Security.AccessControl.AccessControlSections.Access)==outsideAcl,"Setup/update/restore changed the linked outside original");
   RaiderSandbox.RemoveGrantTest(root,profile);Need(Directory.GetAccessControl(protectedFolder).AreAccessRulesProtected,"Uninstall changed protected directory inheritance");
   Need(!Directory.GetAccessControl(root).GetSecurityDescriptorSddlForm(System.Security.AccessControl.AccessControlSections.Access).Contains("S-1-15-2-"),"Uninstall left an updater grant");
   Console.WriteLine("PASS: shared-file setup; verified EXE installation; disposable launch registration; URI pairing; protected file AND folder permissions; readonly repair; production LPAC scan; Lua version; 29 DLLs; selective repair; KB add/overwrite; custom preservation; mod/KB restore; sandbox grant removal; outside original and permissions unchanged.");return 0;
  }catch(Exception ex){Console.WriteLine(ex);return 1;}finally{RaiderSandbox.DeleteAppContainerProfile(profile);}
 }
}
