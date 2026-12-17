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
    // Double-clicking any downloaded/renamed EXE runs setup. Only an explicit
    // portal URI may authorize an analysis/update session.
    return null;
  }
}
