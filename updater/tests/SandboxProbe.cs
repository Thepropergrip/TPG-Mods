using System;
using System.IO;
using System.Linq;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Reflection;
using System.Diagnostics;
using System.ComponentModel;

// Compiled only by Test-Sandbox.ps1. Tests use disposable files, never the installed mod.
class SandboxProbe {
  static bool Denied(Action action) { try{action();return false;}catch(UnauthorizedAccessException){return true;} }
  static int Main(string[] args) {
    if(args[0]=="child")return 0;
    if(args[0]=="worker") {
      string root=AppDomain.CurrentDomain.BaseDirectory;
      try {
        if(!RaiderSandbox.IsContained())throw new Exception("Worker was not contained.");
        var allowed=Path.Combine(root,"allowed.txt");File.WriteAllText(allowed,"Raider content");
        if(File.ReadAllText(allowed)!="Raider content")throw new Exception("Inside read failed.");
        if(File.Exists(Path.Combine(root,"shared.lua")))File.WriteAllText(Path.Combine(root,"shared.lua"),"independent Raider change");
        bool read=Denied(()=>File.ReadAllText(args[1]));
        bool write=Denied(()=>File.WriteAllText(args[1],"unexpected"));
        bool remove=Denied(()=>File.Delete(args[1]));
        bool create=Denied(()=>File.WriteAllText(Path.Combine(Path.GetDirectoryName(args[1]),"outside-new.txt"),"unexpected"));
        // A normal AppContainer could read this ALL APPLICATION PACKAGES sentinel.
        bool lpac=Denied(()=>File.ReadAllText(args[2]));
        bool sibling=Denied(()=>File.ReadAllText(args[3]));
        bool child=false;int childError=0;try{using(var p=Process.Start(new ProcessStartInfo(Path.Combine(root,"probe.exe"),"child"){UseShellExecute=false,CreateNoWindow=true})){p.WaitForExit();}}catch(Win32Exception ex){childError=ex.NativeErrorCode;child=childError==5||childError==1816;}
        var result="Contained=True;InsideReadWrite=True;OutsideReadDenied="+read+";OutsideWriteDenied="+write+";OutsideDeleteDenied="+remove+";OutsideCreateDenied="+create+";AllPackagesAccessDenied="+lpac+";SiblingModDenied="+sibling+";ChildProcessDenied="+child;
        File.WriteAllText(Path.Combine(root,"result.txt"),result+";ChildError="+childError);
        return read&&write&&remove&&create&&lpac&&sibling&&child?0:2;
      }catch(Exception ex){try{File.WriteAllText(Path.Combine(root,"failure.txt"),ex.ToString());}catch{}return 3;}
    }
    if(args[0]=="paths") {
      bool rejected=false;
      try{RaiderSandbox.CheckTree(args[1]);}catch(Exception ex){rejected=ex.Message.Contains("link")||ex.Message.Contains("shared files");}
      Console.WriteLine("LinkedTreeRejected="+rejected);return rejected?0:1;
    }
    if(args[0]=="prepare"){
      var attributes=File.GetAttributes(args[2]);string before=Directory.GetAccessControl(Path.GetDirectoryName(args[2])).GetSecurityDescriptorSddlForm(AccessControlSections.Access),fileBefore=File.GetAccessControl(args[2]).GetSecurityDescriptorSddlForm(AccessControlSections.Access),contents=File.ReadAllText(args[2]);
      int copies=RaiderSandbox.PrepareTree(args[1],null);
      if(File.GetAttributes(args[2])!=attributes||File.ReadAllText(args[2])!=contents||File.GetAccessControl(args[2]).GetSecurityDescriptorSddlForm(AccessControlSections.Access)!=fileBefore||Directory.GetAccessControl(Path.GetDirectoryName(args[2])).GetSecurityDescriptorSddlForm(AccessControlSections.Access)!=before)throw new Exception("Outside content/permissions changed.");
      File.WriteAllText(Path.Combine(args[1],"shared.lua"),"independent setup copy");
      if(File.ReadAllText(args[2])!=contents)throw new Exception("Shared file was not isolated.");
      Console.WriteLine("PrivateCopies="+copies+";OutsideContentAndPermissionsPreserved=True");return copies>0?0:1;
    }
    if(args[0]=="root") {
      bool rejected=false;try{RaiderSandbox.ValidateRaiderRoot(args[1]);}catch{rejected=true;}
      Console.WriteLine("NonRaiderRootRejected="+rejected);return rejected?0:1;
    }
    string profile="TPG.Raider.Probe."+Guid.NewGuid().ToString("N");
    try {
      return RaiderSandbox.RunTest(args[0],Path.Combine(args[0],"probe.exe"),new[]{"worker",args[1],args[2],args[3]},profile);
    }catch(Exception ex){Console.WriteLine(ex);return 4;}
    finally{RaiderSandbox.DeleteAppContainerProfile(profile);}
  }
}
