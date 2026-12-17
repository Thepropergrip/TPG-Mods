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
 static CompanionReport Worker(string mode,string command,bool success=true){
  int code=RaiderSandbox.RunTest(root,exe,new[]{"--worker",local,mode,command},profile);
  var path=Engine.Target(CompanionWorker.JobPath(root,local),"result.json");
  Need(File.Exists(path),"Worker did not produce a result. Exit "+code);
  var report=Engine.Json().Deserialize<CompanionReport>(File.ReadAllText(path));
  File.WriteAllText(Path.Combine(Path.GetDirectoryName(root),mode+"-"+command+"-"+(success?"ok":"fail")+".json"),Engine.Json().Serialize(report));
  if(command=="analyze"&&report.installedVersion=="0.49.15")File.WriteAllText(Path.Combine(Path.GetDirectoryName(root),"mod-needs.json"),Engine.Json().Serialize(report));
  Need(success?code==0:code!=0,"Unexpected worker result: "+report.message+" ("+code+")");return report;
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
   Pack("mod","apply",scan,args[3]);
   var locked=Engine.Target(root,manifest.files.Last(f=>f.path.EndsWith(".dll")).path);
   using(var stream=new FileStream(locked,FileMode.Open,FileAccess.Read,FileShare.Read)){var failed=Worker("mod","apply",false);Need(failed.stage=="failed","Locked-file failure was not reported");}
   Need(File.ReadAllText(entry).Contains("0.49.15")&&File.ReadAllText(protectedPath)=="broken lua","Failed install was not automatically undone");Need(!Directory.Exists(Engine.Target(job,"transaction")),"Completed automatic recovery retained old copies");
   Pack("mod","apply",scan,args[3]);var done=Worker("mod","apply");Need(done.stage=="complete","Mod apply failed");foreach(var f in manifest.files.Where(f=>!CompanionWorker.Kneeboard(f.path)))Need(Engine.Hash(Engine.Target(root,f.path))==f.sha256,"File mismatch: "+f.path);Need(File.ReadAllText(Engine.Target(root,kb[0].path))=="personal existing page","Mod update changed kneeboard");
   var kbscan=Worker("kneeboard","analyze");Need(kbscan.rows.Count(r=>r.status=="missing")==kb.Length-1,"Kneeboard names not checked");Pack("kneeboard","add",kbscan,args[4]);Worker("kneeboard","add");Need(File.ReadAllText(Engine.Target(root,kb[0].path))=="personal existing page","Add overwrote existing page");Need(File.ReadAllText(Engine.Target(root,"KNEEBOARD/custom.png"))=="custom page","Custom page changed");
   kbscan=Worker("kneeboard","analyze");Pack("kneeboard","overwrite",kbscan,args[4]);Worker("kneeboard","overwrite");foreach(var f in kb)Need(Engine.Hash(Engine.Target(root,f.path))==f.sha256,"Overwrite did not match current page");Need(File.ReadAllText(Engine.Target(root,"KNEEBOARD/custom.png"))=="custom page","Overwrite removed custom page");
   Need(!Directory.Exists(Engine.Target(job,"transaction"))&&!Directory.Exists(Engine.Target(job,"packed")),"Successful operation kept temporary payloads or old copies");
   string interrupted=CompanionWorker.JobPath(root,Guid.NewGuid().ToString("N")),pending=Engine.Target(interrupted,"transaction");Directory.CreateDirectory(Engine.Target(pending,"backup"));File.WriteAllText(Engine.Target(pending,"mode.txt"),"mod");File.Copy(entry,Engine.Target(pending,"backup/entry.lua"));Engine.SaveJournal(pending,new Journal{root=root,status="applying",changes=new List<Change>{new Change{path="entry.lua",existed=true}}});File.WriteAllText(entry,"interrupted partial version");Worker("mod","analyze");Need(Engine.Hash(entry)==manifest.files.First(f=>f.path=="entry.lua").sha256&&!Directory.Exists(pending),"Interrupted operation was not automatically recovered and cleared");
   string retiredRelative=CompanionWorker.Tools+"/Backups/mod-"+Guid.NewGuid().ToString("N"),retired=Engine.Target(root,retiredRelative);Directory.CreateDirectory(Engine.Target(retired,"backup"));File.WriteAllText(Engine.Target(retired,"backup/entry.lua"),"retired old version");Engine.SaveJournal(retired,new Journal{root=root,status="complete",changes=new List<Change>{new Change{path="entry.lua",existed=true}}});File.WriteAllText(Engine.Target(root,CompanionWorker.Tools+"/mod-backup.txt"),retiredRelative);Worker("mod","analyze");Need(!Directory.Exists(retired)&&!File.Exists(Engine.Target(root,CompanionWorker.Tools+"/mod-backup.txt"))&&Engine.Hash(entry)==manifest.files.First(f=>f.path=="entry.lua").sha256,"Retired manual Restore data was kept or changed the current installation");
   var rejected=Worker("mod","restore",false);Need(rejected.message=="Unsupported file operation.","Removed Restore command is still accepted");
   Need(Engine.Hash(outside)==outsideHash&&File.GetAccessControl(outside).GetSecurityDescriptorSddlForm(System.Security.AccessControl.AccessControlSections.Access)==outsideAcl,"Setup/update/restore changed the linked outside original");
   RaiderSandbox.RemoveGrantTest(root,profile);Need(Directory.GetAccessControl(protectedFolder).AreAccessRulesProtected,"Uninstall changed protected directory inheritance");
   Need(!Directory.GetAccessControl(root).GetSecurityDescriptorSddlForm(System.Security.AccessControl.AccessControlSections.Access).Contains("S-1-15-2-"),"Uninstall left an updater grant");
   Console.WriteLine("PASS: setup and disposable registration; protected/readonly files and folders; production LPAC scan; 29 DLL selective repair; KB add/overwrite and custom preservation; locked-file automatic recovery; interrupted-operation recovery; temporary copies cleared; manual Restore rejected; sandbox grant removal; outside original unchanged.");return 0;
  }catch(Exception ex){Console.WriteLine(ex);return 1;}finally{RaiderSandbox.DeleteAppContainerProfile(profile);}
 }
}
