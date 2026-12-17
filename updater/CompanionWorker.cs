using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Text.RegularExpressions;

public class Comparison { public string path; public string status; public long bytes; }
public class CompanionReport { public string stage; public string message; public string installedVersion; public string latestVersion; public bool canRestore; public bool ack; public List<Comparison> rows; }
internal static class CompanionWorker {
  internal const string Tools="_TPGUpdater";
  internal static bool Kneeboard(string path){return path.Split('/').Any(p=>p.Equals("KNEEBOARD",StringComparison.OrdinalIgnoreCase));}
  internal static string JobPath(string root,string id){if(!Regex.IsMatch(id??"","^[a-f0-9]{32}$"))throw new Exception("Invalid local task.");return Engine.Target(root,Tools+"/Jobs/"+id);}
  internal static FileEntry[] Managed(Manifest manifest,string mode){
    if(manifest.root!="TPG_Raider_Drone")throw new Exception("This release is not Raider.");
    if(manifest.files.Any(f=>f.path.Split('/')[0].Equals(Tools,StringComparison.OrdinalIgnoreCase)))throw new Exception("Release cannot replace helper state.");
    if(mode=="mod")return manifest.files.Where(f=>!Kneeboard(f.path)).ToArray();
    if(mode!="kneeboard"||manifest.kneeboard==null)throw new Exception("Unsupported task.");
    return manifest.kneeboard.files.Select(f=>new FileEntry{path="KNEEBOARD/"+f.path,sha256=f.sha256,size=f.size,offset=f.offset,compressedSize=f.compressedSize,method=f.method}).ToArray();
  }
  internal static string Pointer(string root,string mode){return Engine.Target(root,Tools+"/"+mode+"-backup.txt");}
  internal static string Backup(string root,string mode){
    var pointer=Pointer(root,mode);if(!File.Exists(pointer))return null;
    var relative=File.ReadAllText(pointer);if(!Regex.IsMatch(relative,@"^_TPGUpdater/Backups/"+mode+@"-[a-f0-9]{32}$"))throw new Exception("Invalid backup reference.");
    return Engine.Target(root,relative);
  }
  internal static CompanionReport Scan(string root,Manifest manifest,string mode,Action<int,int> progress=null){
    var entry=Engine.Target(root,"entry.lua");if(!File.Exists(entry))throw new Exception("Raider entry.lua was not found. Install the full mod first.");
    var match=Regex.Match(File.ReadAllText(entry),"version\\s*=\\s*[\"']([^\"']+)[\"']");var version=match.Success?match.Groups[1].Value:"Unknown";
    var canonical=manifest.files.FirstOrDefault(f=>f.path=="entry.lua");
    // An unrecognized/modified entry cannot establish the installed variant safely.
    bool dllSafety=version!=manifest.version||canonical==null||Engine.Hash(entry)!=canonical.sha256;
    var report=new CompanionReport{stage="analyzed",installedVersion=version,latestVersion=manifest.version,canRestore=Backup(root,mode)!=null,rows=new List<Comparison>()};
    var files=Managed(manifest,mode);int done=0;
    foreach(var f in files){
      var path=Engine.Target(root,f.path);bool exists=File.Exists(path);string state;
      if(!exists)state="missing";
      else if(mode=="kneeboard")state="present";
      else if(f.path.EndsWith(".dll",StringComparison.OrdinalIgnoreCase))state=dllSafety?"safety":"present";
      else state=new FileInfo(path).Length==f.size&&Engine.Hash(path)==f.sha256?"matching":"changed";
      report.rows.Add(new Comparison{path=f.path,status=state,bytes=f.compressedSize});
      done++;if(progress!=null&&(done%16==0||done==files.Length))progress(done,files.Length);
    }
    report.message=mode=="mod"?"File check complete. Review the results, close DCS, then apply the update or repair.":"Filename check complete. Add keeps existing filenames; overwrite replaces current-release pages. Other pages are kept.";
    return report;
  }
  internal static List<FileEntry> Selected(Manifest manifest,string mode,string command,CompanionReport scan){
    var managed=Managed(manifest,mode);
    if(command=="overwrite"&&mode=="kneeboard")return managed.ToList();
    if((command!="apply"||mode!="mod")&&(command!="add"||mode!="kneeboard"))throw new Exception("Unsupported file operation.");
    var names=new HashSet<string>(scan.rows.Where(r=>r.status=="missing"||(mode=="mod"&&(r.status=="changed"||r.status=="safety"))).Select(r=>r.path),StringComparer.OrdinalIgnoreCase);
    return managed.Where(f=>names.Contains(f.path)).ToList();
  }
  internal static void Restore(string root,string mode){
    var backup=Backup(root,mode);if(backup==null)throw new Exception("No backup is available.");
    var journal=Engine.Json().Deserialize<Journal>(File.ReadAllText(Engine.Target(backup,"journal.json")));
    if(!String.Equals(Path.GetFullPath(journal.root),Path.GetFullPath(root),StringComparison.OrdinalIgnoreCase)||journal.changes.Any(c=>Kneeboard(c.path)!=(mode=="kneeboard")||c.path.Split('/')[0].Equals(Tools,StringComparison.OrdinalIgnoreCase)))throw new Exception("Backup does not match this task.");
    foreach(var c in journal.changes)Engine.Target(root,c.path);
    Engine.Restore(backup);File.Delete(Pointer(root,mode));
  }
  internal static int Run(string root,string id,string mode,string command){
    if(!RaiderSandbox.IsContained())throw new Exception("The file worker must run in its Windows sandbox.");
    string job=JobPath(root,id),output=Engine.Target(job,"result.json");
    try {
      var manifest=Engine.Verify(File.ReadAllText(Engine.Target(job,"manifest.json")));
      CompanionReport report;
      if(command=="analyze")report=Scan(root,manifest,mode,(done,total)=>File.WriteAllText(Engine.Target(job,"progress.json"),Engine.Json().Serialize(new[]{done,total})));
      else if(command=="restore"){Restore(root,mode);report=Scan(root,manifest,mode);report.stage="restored";report.message="Previous files restored. Start a new check before updating again.";}
      else {
        var before=Scan(root,manifest,mode);var selected=Selected(manifest,mode,command,before);
        // Every staged path comes from the signed manifest, never from a browser report.
        var managed=Managed(manifest,mode);
        foreach(var f in selected){
          int index=Array.FindIndex(managed,p=>p.path==f.path);var packed=Engine.Target(job,"packed/"+index+".bin");
          if(!File.Exists(packed)||new FileInfo(packed).Length!=f.compressedSize)throw new Exception("Files changed after the check, or a download is incomplete. Start a new check. No files were installed.");
          using(var stream=File.OpenRead(packed))Engine.Decode(stream,f,Engine.Target(Path.Combine(job,"staged"),f.path));
        }
        var prior=Backup(root,mode);if(prior!=null){var priorJournal=Engine.Json().Deserialize<Journal>(File.ReadAllText(Engine.Target(prior,"journal.json")));if(priorJournal.status=="applying")throw new Exception("An interrupted update needs recovery. Select Restore previous files first.");}
        if(selected.Count>0){
          string relative=Tools+"/Backups/"+mode+"-"+Guid.NewGuid().ToString("N"),transaction=Engine.Target(root,relative);Directory.CreateDirectory(transaction);
          foreach(var f in selected){var target=Engine.Target(Path.Combine(transaction,"staged"),f.path);Directory.CreateDirectory(Path.GetDirectoryName(target));File.Copy(Engine.Target(Path.Combine(job,"staged"),f.path),target);}
          Engine.SaveJournal(transaction,new Journal{root=Path.GetFullPath(root),status="prepared"});
          File.WriteAllText(Pointer(root,mode),relative);
          // Custom files are preserved. Obsolete removal needs a separately reviewed allowlist.
          Engine.Apply(root,new Manifest{files=selected.ToArray(),obsolete=new ObsoleteEntry[0]},selected,transaction,p=>{});
          foreach(var f in selected)if(Engine.Hash(Engine.Target(root,f.path))!=f.sha256){Restore(root,mode);throw new Exception("Final verification failed. Previous files were restored.");}
        }
        report=Scan(root,manifest,mode);report.stage="complete";report.message=selected.Count+" file"+(selected.Count==1?"":"s")+" installed and verified. "+(mode=="mod"?"Kneeboards and custom files were kept.":"Other kneeboard pages were kept.");
      }
      File.WriteAllText(output,Engine.Json().Serialize(report));return 0;
    }catch(Exception ex){File.WriteAllText(Engine.Target(job,"worker-error.txt"),ex.ToString());File.WriteAllText(output,Engine.Json().Serialize(new CompanionReport{stage="failed",message=ex.Message,installedVersion="Unknown",latestVersion="",canRestore=Backup(root,mode)!=null}));return 1;}
  }
}
