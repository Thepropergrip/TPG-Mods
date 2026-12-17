using System;
using System.IO;
using System.Text.RegularExpressions;

internal static class RaiderLaunchLink {
  internal static string Ticket(string[] args,string executablePath){
    if(args==null)throw new ArgumentException("Missing launch arguments.");
    string value=args.Length==1?args[0]:"";
    var uri=Regex.Match(value,@"^(?i:tpg-raider://start)/?\?ticket=([A-Za-z0-9_-]{43})$",RegexOptions.CultureInvariant);
    if(uri.Success)return uri.Groups[1].Value;
    if(args.Length!=0)throw new Exception("Invalid portal link. Start a new check in the portal.");
    var file=Regex.Match(Path.GetFileNameWithoutExtension(executablePath),@"^TPG-Raider-Tools--([A-Za-z0-9_-]{43})(?: \([0-9]+\))?$");
    return file.Success?file.Groups[1].Value:null;
  }
}
