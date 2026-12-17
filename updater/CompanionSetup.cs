using System;
using System.IO;
using Microsoft.Win32;

internal static class CompanionSetup {
  internal const string Exe="TPG-Raider-Tools.exe";
  internal static string PrepareAndCopy(string root,string source,Action<int,int> progress){
    RaiderSandbox.PrepareTree(root,progress);
    var directory=Engine.Target(root,CompanionWorker.Tools);Directory.CreateDirectory(directory);
    string target=Engine.Target(root,CompanionWorker.Tools+"/"+Exe);
    if(!String.Equals(Path.GetFullPath(source),target,StringComparison.OrdinalIgnoreCase))File.Copy(source,target,true);
    if(Engine.Hash(source)!=Engine.Hash(target))throw new IOException("The Raider tool copy could not be verified.");
    return target;
  }
  internal static void Register(RegistryKey key,string target){
    key.SetValue("","TPG Raider Updater Tool");key.SetValue("URL Protocol","");
    using(var command=key.CreateSubKey(@"shell\open\command"))command.SetValue("",RaiderSandbox.Quote(target)+" \"%1\"");
  }
}
