using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Collections.Generic;
using System.Security.Cryptography;

// Windows enforces the worker's file boundary. The small launcher remains trusted
// to choose the Raider folder, grant its SID access and start this worker.
internal static class RaiderSandbox {
  [StructLayout(LayoutKind.Sequential)] struct SidAttributes { public IntPtr Sid; public uint Attributes; }
  [StructLayout(LayoutKind.Sequential)] struct SecurityCapabilities { public IntPtr Sid, Capabilities; public uint Count, Reserved; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct StartupInfo {
    public int cb; public string reserved, desktop, title; public uint x,y,xsize,ysize,xcount,ycount,fill,flags; public short show,reservedSize; public IntPtr reserved2,input,output,error;
  }
  [StructLayout(LayoutKind.Sequential)] struct StartupInfoEx { public StartupInfo info; public IntPtr attributes; }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process,thread; public uint pid,tid; }
  [StructLayout(LayoutKind.Sequential)] struct BasicJobLimits { public long processTime,jobTime; public uint flags; public UIntPtr minWorking,maxWorking; public uint active; public UIntPtr affinity; public uint priority,scheduling; }
  [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes; }
  [StructLayout(LayoutKind.Sequential)] struct JobLimits { public BasicJobLimits basic; public IoCounters io; public UIntPtr processMemory,jobMemory,peakProcessMemory,peakJobMemory; }
  [StructLayout(LayoutKind.Sequential)] struct FileInformation { public uint attributes; public System.Runtime.InteropServices.ComTypes.FILETIME created,accessed,written; public uint volume,sizeHigh,sizeLow,links,indexHigh,indexLow; }
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFile(string path,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle handle,out FileInformation info);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool MoveFileEx(string source,string target,uint flags);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetFileInformationByHandle(SafeFileHandle file,int kind,IntPtr information,uint size);
  [DllImport("userenv.dll", CharSet=CharSet.Unicode)] static extern int CreateAppContainerProfile(string name,string display,string description,IntPtr capabilities,uint count,out IntPtr sid);
  [DllImport("userenv.dll", CharSet=CharSet.Unicode)] static extern int DeriveAppContainerSidFromAppContainerName(string name,out IntPtr sid);
  [DllImport("userenv.dll", CharSet=CharSet.Unicode)] internal static extern int DeleteAppContainerProfile(string name);
  [DllImport("advapi32.dll")] static extern IntPtr FreeSid(IntPtr sid);
  [DllImport("kernelbase.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool DeriveCapabilitySidsFromName(string name,out IntPtr groups,out uint groupCount,out IntPtr capabilities,out uint capabilityCount);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,uint flags,ref IntPtr size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
  [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string app,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr environment,string cwd,ref StartupInfoEx startup,out ProcessInfo process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint milliseconds);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr security,string name);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int kind,ref JobLimits limits,int size);
  [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
  [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool OpenProcessToken(IntPtr process,uint access,out IntPtr token);
  [DllImport("advapi32.dll",SetLastError=true)] static extern bool GetTokenInformation(IntPtr token,int kind,out int result,int size,out int returned);
  [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath(ref Guid folder,uint flags,IntPtr token,out IntPtr path);
  internal static string SavedGamesPath() {
    // Resolve Windows' actual Saved Games location, including a relocated folder.
    var id=new Guid("4C5C32FF-BB9D-43B0-B5B4-2D72E54EAAA4");IntPtr pointer;
    Marshal.ThrowExceptionForHR(SHGetKnownFolderPath(ref id,0,IntPtr.Zero,out pointer));
    string saved;try{saved=Marshal.PtrToStringUni(pointer);}finally{Marshal.FreeCoTaskMem(pointer);}
    return saved;
  }
  internal static string ValidateRaiderRoot(string root) {
    string saved=SavedGamesPath();root=Path.GetFullPath(root).TrimEnd('\\');
    var relative=root.Substring(Math.Min(root.Length,saved.TrimEnd('\\').Length));
    if(!root.StartsWith(saved.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase)||!Regex.IsMatch(relative,@"^\\DCS(?:[._-][A-Za-z0-9_-]+)?\\Mods\\aircraft\\TPG_Raider_Drone$",RegexOptions.IgnoreCase))
      throw new Exception("Choose Raider inside Saved Games, DCS, Mods, aircraft. Other folders are not permitted.");
    return root;
  }
  internal static bool IsContained() {
    IntPtr token; if(!OpenProcessToken(GetCurrentProcess(),8,out token))throw new Win32Exception();
    try { int result,returned; if(!GetTokenInformation(token,29,out result,4,out returned))throw new Win32Exception(); return result!=0; }finally{CloseHandle(token);}
  }
  internal static string Quote(string arg) {
    if(arg.IndexOf('\0')>=0)throw new ArgumentException("Invalid argument.");
    var b=new StringBuilder("\"");int slashes=0;
    foreach(char c in arg){if(c=='\\'){slashes++;continue;}if(c=='\"'){b.Append('\\',slashes*2+1);b.Append(c);}else{b.Append('\\',slashes);b.Append(c);}slashes=0;}
    return b.Append('\\',slashes*2).Append('"').ToString();
  }
  internal static void CheckTree(string root) {
    InspectTree(root,null);
  }
  static void InspectTree(string root,List<string> shared) {
    root=Path.GetFullPath(root);
    // Check parents as well: a redirected Saved Games folder is not silently trusted.
    for(string p=root;!String.IsNullOrEmpty(p);p=Path.GetDirectoryName(p))
      if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)throw new Exception("Raider must be in a regular folder, without links or junctions.");
    CheckChildren(root,shared);
  }
  static void CheckChildren(string folder,List<string> shared) {
    if(folder.Length>=240&&!folder.StartsWith(@"\\?\",StringComparison.Ordinal))folder=@"\\?\"+folder;
    foreach(string item in Directory.EnumerateFileSystemEntries(folder)) {
      string path=item.Length>=240&&!item.StartsWith(@"\\?\",StringComparison.Ordinal)?@"\\?\"+item:item;
      var attributes=File.GetAttributes(path);
      if((attributes&FileAttributes.ReparsePoint)!=0)throw new Exception("The Raider folder contains a link or junction. Setup stopped.");
      if((attributes&FileAttributes.Directory)!=0){CheckChildren(path,shared);continue;}
      using(var handle=CreateFile(path,0,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero)) {
        FileInformation info;if(handle.IsInvalid||!GetFileInformationByHandle(handle,out info))throw new Win32Exception();
        if(info.links!=1){if(shared==null)throw new Exception("Raider has shared files that need preparation. Close this tool and open it again to prepare them.");shared.Add(path);}
      }
    }
  }
  internal static int PrepareTree(string root,Action<int,int> progress) {
    var shared=new List<string>();InspectTree(root,shared);
    int done=0;
    foreach(var path in shared){
      string temporary=Path.Combine(Path.GetDirectoryName(path),".tpg-private-"+Guid.NewGuid().ToString("N")+".tmp");
      try {
        // Work only on the directory entry inside Raider. Never change the old
        // file object's ACL/attributes: its other names can be outside Raider.
        var modified=File.GetLastWriteTimeUtc(path);
        using(var input=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read)){
          using(var output=new FileStream(temporary,FileMode.CreateNew,FileAccess.Write,FileShare.None)){input.CopyTo(output);output.Flush(true);}
          input.Position=0;string sourceHash,targetHash;
          using(var sha=SHA256.Create())sourceHash=BitConverter.ToString(sha.ComputeHash(input));
          using(var copy=File.OpenRead(temporary))using(var sha=SHA256.Create())targetHash=BitConverter.ToString(sha.ComputeHash(copy));
          if(sourceHash!=targetHash)throw new IOException("A private Raider copy could not be verified.");
        }
        File.SetLastWriteTimeUtc(temporary,modified);
        if(!MoveFileEx(temporary,path,1|8)){
          if((File.GetAttributes(path)&FileAttributes.ReadOnly)==0)throw new Win32Exception();
          // Ignore the destination's readonly flag for this directory entry only;
          // do not clear attributes on the shared original object.
          var name=Encoding.Unicode.GetBytes(path);int nameOffset=IntPtr.Size==8?20:12;
          IntPtr info=Marshal.AllocHGlobal(nameOffset+name.Length+2);
          try{
            for(int n=0;n<nameOffset;n++)Marshal.WriteByte(info,n,0);
            Marshal.WriteInt32(info,0,0x41);Marshal.WriteInt32(info,nameOffset-4,name.Length);Marshal.Copy(name,0,IntPtr.Add(info,nameOffset),name.Length);Marshal.WriteInt16(info,nameOffset+name.Length,0);
            using(var handle=CreateFile(temporary,0x10000,7,IntPtr.Zero,3,0x00200000,IntPtr.Zero))
              if(handle.IsInvalid||!SetFileInformationByHandle(handle,22,info,(uint)(nameOffset+name.Length+2)))throw new Win32Exception();
          }finally{Marshal.FreeHGlobal(info);}
        }
        done++;if(progress!=null)progress(done,shared.Count);
      } finally {if(File.Exists(temporary))File.Delete(temporary);}
    }
    CheckTree(root);return done;
  }
  internal static int Run(string root,string executable,string[] args) {
    root=ValidateRaiderRoot(root);
    // Stable identity per Windows user and Raider install, not controlled by the portal.
    return Launch(root,executable,args,ProfileName(root));
  }
  internal static string ProfileName(string root){using(var hash=SHA256.Create())return "TPG.Raider."+BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(root).TrimEnd('\\').ToLowerInvariant()))).Replace("-","").Substring(0,32);}
  internal static void RemoveGrant(string root){
    root=ValidateRaiderRoot(root);ClearGrant(root,ProfileName(root));
  }
  static void ClearGrant(string root,string profile){
    CheckTree(root);IntPtr sid;
    Marshal.ThrowExceptionForHR(DeriveAppContainerSidFromAppContainerName(profile,out sid));
    try{RemoveGrantTree(root,new SecurityIdentifier(sid));}finally{FreeSid(sid);}
    int result=DeleteAppContainerProfile(profile);if(result<0&&result!=unchecked((int)0x80070002))Marshal.ThrowExceptionForHR(result);
  }
  static void RemoveGrantTree(string folder,SecurityIdentifier identity){
    if(folder.Length>=240&&!folder.StartsWith(@"\\?\",StringComparison.Ordinal))folder=@"\\?\"+folder;
    // Remove children first, then the root's inherited grant. Preserve protection
    // and every other principal's existing permissions.
    foreach(var path in Directory.EnumerateFileSystemEntries(folder)){
      var attributes=File.GetAttributes(path);if((attributes&FileAttributes.ReparsePoint)!=0)throw new Exception("A linked folder appeared. Uninstall stopped.");
      if((attributes&FileAttributes.Directory)!=0)RemoveGrantTree(path,identity);
      else{var acl=File.GetAccessControl(path);acl.PurgeAccessRules(identity);File.SetAccessControl(path,acl);}
    }
    var directoryAcl=Directory.GetAccessControl(folder);directoryAcl.PurgeAccessRules(identity);Directory.SetAccessControl(folder,directoryAcl);
  }
#if TPG_SANDBOX_TESTS
  internal static int RunTest(string root,string executable,string[] args,string profile) { return Launch(root,executable,args,profile); }
  internal static void RemoveGrantTest(string root,string profile){ClearGrant(root,profile);}
#endif
  static int Launch(string root,string executable,string[] args,string profile) {
    root=Path.GetFullPath(root); executable=Path.GetFullPath(executable);
    if(!executable.StartsWith(root.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase))throw new Exception("The worker must be inside Raider.");
    CheckTree(root);
    IntPtr sid=IntPtr.Zero,list=IntPtr.Zero,caps=IntPtr.Zero,policy=IntPtr.Zero,job=IntPtr.Zero,capArray=IntPtr.Zero,capSid=IntPtr.Zero; ProcessInfo process=new ProcessInfo(); bool initialized=false;
    try {
      int hr=CreateAppContainerProfile(profile,"TPG Raider tools","Restricted Raider updater",IntPtr.Zero,0,out sid);
      if(hr<0){if(hr!=unchecked((int)0x800700B7))Marshal.ThrowExceptionForHR(hr);Marshal.ThrowExceptionForHR(DeriveAppContainerSidFromAppContainerName(profile,out sid));}
      var identity=new SecurityIdentifier(sid);
      var acl=Directory.GetAccessControl(root);
      if(acl.AreAccessRulesProtected)OwnerInheritance(acl);
      acl.AddAccessRule(new FileSystemAccessRule(identity,FileSystemRights.ReadAndExecute|FileSystemRights.Write|FileSystemRights.DeleteSubdirectoriesAndFiles,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
      acl.AddAccessRule(new FileSystemAccessRule(identity,FileSystemRights.Delete,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.InheritOnly,AccessControlType.Allow));
      Directory.SetAccessControl(root,acl);
      GrantProtectedChildren(root,identity);
      // No broad file-system capability. Windows runtime access uses its own ACLs.
      IntPtr groups,named;uint groupCount,namedCount;
      if(!DeriveCapabilitySidsFromName("registryRead",out groups,out groupCount,out named,out namedCount))throw new Win32Exception();
      for(int i=0;i<groupCount;i++)LocalFree(Marshal.ReadIntPtr(groups,i*IntPtr.Size));LocalFree(groups);
      if(namedCount!=1)throw new Exception("Windows capability unavailable.");capSid=Marshal.ReadIntPtr(named);LocalFree(named);
      capArray=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SidAttributes)));Marshal.StructureToPtr(new SidAttributes{Sid=capSid,Attributes=4},capArray,false);
      var sc=new SecurityCapabilities { Sid=sid, Capabilities=capArray, Count=1 };
      caps=Marshal.AllocHGlobal(Marshal.SizeOf(sc));Marshal.StructureToPtr(sc,caps,false);
      IntPtr length=IntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,2,0,ref length);list=Marshal.AllocHGlobal(length);
      if(!InitializeProcThreadAttributeList(list,2,0,ref length))throw new Win32Exception(); initialized=true;
      if(!UpdateProcThreadAttribute(list,0,new IntPtr(0x20009),caps,new IntPtr(Marshal.SizeOf(sc)),IntPtr.Zero,IntPtr.Zero))throw new Win32Exception();
      // LPAC opts out of ALL APPLICATION PACKAGES access. Never fall back to a normal process.
      policy=Marshal.AllocHGlobal(4);Marshal.WriteInt32(policy,1);
      if(!UpdateProcThreadAttribute(list,0,new IntPtr(0x2000f),policy,new IntPtr(4),IntPtr.Zero,IntPtr.Zero))throw new Win32Exception();
      var startup=new StartupInfoEx();startup.info.cb=Marshal.SizeOf(startup);startup.attributes=list;
      var command=new StringBuilder(Quote(executable));foreach(var arg in args)command.Append(" ").Append(Quote(arg));
      job=CreateJobObject(IntPtr.Zero,null);if(job==IntPtr.Zero)throw new Win32Exception();
      var limits=new JobLimits{basic=new BasicJobLimits{flags=0x2000|8,active=1}};
      if(!SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(limits)))throw new Win32Exception();
      if(!CreateProcess(executable,command,IntPtr.Zero,IntPtr.Zero,false,0x80000|0x08000000|4,IntPtr.Zero,root,ref startup,out process))throw new Win32Exception();
      if(!AssignProcessToJobObject(job,process.process)){TerminateProcess(process.process,1);throw new Win32Exception();}
      if(ResumeThread(process.thread)==UInt32.MaxValue){TerminateProcess(process.process,1);throw new Win32Exception();}
      if(WaitForSingleObject(process.process,120000)!=0){TerminateProcess(process.process,1);throw new Exception("Sandbox worker did not finish.");}
      uint code;if(!GetExitCodeProcess(process.process,out code))throw new Win32Exception();return unchecked((int)code);
    } finally {
      if(process.thread!=IntPtr.Zero)CloseHandle(process.thread);if(process.process!=IntPtr.Zero)CloseHandle(process.process);
      if(job!=IntPtr.Zero)CloseHandle(job);
      if(initialized)DeleteProcThreadAttributeList(list);if(list!=IntPtr.Zero)Marshal.FreeHGlobal(list);if(caps!=IntPtr.Zero)Marshal.FreeHGlobal(caps);if(policy!=IntPtr.Zero)Marshal.FreeHGlobal(policy);if(capArray!=IntPtr.Zero)Marshal.FreeHGlobal(capArray);if(capSid!=IntPtr.Zero)LocalFree(capSid);if(sid!=IntPtr.Zero)FreeSid(sid);
    }
  }
  static void GrantProtectedChildren(string folder,SecurityIdentifier identity){
    if(folder.Length>=240&&!folder.StartsWith(@"\\?\",StringComparison.Ordinal))folder=@"\\?\"+folder;
    foreach(string item in Directory.EnumerateFileSystemEntries(folder)){
      string path=item.Length>=240&&!item.StartsWith(@"\\?\",StringComparison.Ordinal)?@"\\?\"+item:item;
      var attributes=File.GetAttributes(path);if((attributes&FileAttributes.ReparsePoint)!=0)throw new Exception("A linked folder appeared while preparing Raider. Start again.");
      if((attributes&FileAttributes.Directory)!=0){
        var acl=Directory.GetAccessControl(path);
        if(acl.AreAccessRulesProtected){
          acl.AddAccessRule(new FileSystemAccessRule(identity,FileSystemRights.ReadAndExecute|FileSystemRights.Write|FileSystemRights.DeleteSubdirectoriesAndFiles|FileSystemRights.Delete,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.None,AccessControlType.Allow));
          // A protected folder can have non-inheritable OWNER RIGHTS only.
          // Give newly created descendants their ordinary owner access as well
          // as the app SID: Windows checks both halves of an LPAC token.
          OwnerInheritance(acl);
          Directory.SetAccessControl(path,acl);
        }
        GrantProtectedChildren(path,identity);
      }else{
        var acl=File.GetAccessControl(path);
        if(acl.AreAccessRulesProtected){acl.AddAccessRule(new FileSystemAccessRule(identity,FileSystemRights.ReadAndExecute|FileSystemRights.Write|FileSystemRights.Delete,AccessControlType.Allow));File.SetAccessControl(path,acl);}
      }
    }
  }
  static void OwnerInheritance(DirectorySecurity acl){acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(WellKnownSidType.CreatorOwnerSid,null),FileSystemRights.ReadAndExecute|FileSystemRights.Write|FileSystemRights.DeleteSubdirectoriesAndFiles|FileSystemRights.Delete,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,PropagationFlags.InheritOnly,AccessControlType.Allow));}
}
