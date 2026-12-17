using System;
using System.IO;
using System.Linq;

// Read-only checks for the real Windows startup path. No setup, registration,
// permission changes, network calls or installed-mod writes are performed.
class StartupProbe {
  static int Main() {
    try {
      string ticket="AbC_"+new string('x',39);
      foreach(var link in new[]{"tpg-raider://start?ticket="+ticket,"tpg-raider://start/?ticket="+ticket,"TPG-RAIDER://START?ticket="+ticket})
        if(RaiderLaunchLink.Ticket(new[]{link},"TPG-Raider-Tools.exe")!=ticket)throw new Exception("Portal URI did not pass its one-use ticket.");
      foreach(var name in new[]{"TPG Raider Updater Tool.exe","TPG Raider Updater Tool (1).exe","renamed.exe","TPG-Raider-Tools--"+ticket+".exe"})
        if(RaiderLaunchLink.Ticket(new string[0],name)!=null)throw new Exception("Filename must not authorize a portal session.");
      bool bad=false;try{RaiderLaunchLink.Ticket(new[]{"tpg-raider://start?ticket="+ticket+"&command=anything"},"tool.exe");}catch{bad=true;}
      if(!bad)throw new Exception("Unexpected URI parameters were accepted.");
      string saved=RaiderSandbox.SavedGamesPath();
      if(!Directory.Exists(saved))throw new Exception("Windows returned a missing Saved Games folder.");
      var valid=Path.Combine(saved,"DCS","Mods","aircraft","TPG_Raider_Drone");
      if(RaiderSandbox.ValidateRaiderRoot(valid)!=valid)throw new Exception("Valid Raider root was rejected.");
      foreach(var outside in new[]{saved,Path.Combine(saved,"DCS","Mods","aircraft","OtherMod"),Path.Combine(saved,"DCS","Mods","aircraft","TPG_Raider_Drone","..","OtherMod"),Path.Combine(saved,"DCS","Mods","aircraft","TPG_Raider_Drone-extra")}){
        bool rejected=false;try{RaiderSandbox.ValidateRaiderRoot(outside);}catch(InvalidOperationException){throw;}catch(Exception e){rejected=e.Message.StartsWith("Choose Raider inside Saved Games");}
        if(!rejected)throw new Exception("Wrong location was not rejected by the path policy.");
      }
      int installations=Directory.GetDirectories(saved,"DCS*").Count(p=>File.Exists(Path.Combine(p,"Mods","aircraft","TPG_Raider_Drone","entry.lua")));
      Console.WriteLine("PASS: real Saved Games lookup, valid Raider root, outside-root rejection, DCS discovery, clean/renamed setup filenames and explicit custom-URI pairing. Found Raider installations: "+installations);return 0;
    }catch(Exception e){Console.WriteLine("FAIL: "+e.GetType().Name+" HRESULT 0x"+e.HResult.ToString("X8")+": "+e.Message);return 1;}
  }
}
