using System;
using System.Linq;
internal sealed class CompanionOutcome {
 internal string Title,Detail;internal bool Success;internal int Needed;
 internal static CompanionOutcome From(CompanionReport report,string mode){
  var value=new CompanionOutcome();var rows=report.rows;bool kb=mode=="kneeboard";
  value.Needed=rows==null?0:rows.Count(r=>r.status!="matching"&&r.status!="present");
  if(report.stage=="failed"){value.Title="The check or update could not finish";value.Detail=report.message;return value;}
  if(rows==null||rows.Count==0){value.Title="Waiting for file results";value.Detail="Keep the tool open while your files are checked.";return value;}
  if(value.Needed>0){value.Title=kb?"Kneeboard pages are missing":"Update or repair needed";value.Detail=value.Needed+" file"+(value.Needed==1?"":"s")+(kb?" missing. Return to the portal to add them or overwrite current-release pages.":" need updating or repair. Return to the portal and click Apply update or repair.");return value;}
  value.Success=true;
  value.Title=kb?(report.stage=="complete"?"Kneeboard update complete":"Kneeboard filenames are all present"):(report.stage=="complete"?"Raider update complete":"Your Raider files are up to date");
  value.Detail=kb?(report.stage=="complete"?report.message:"All "+rows.Count+" current filenames are present. Names were checked, not page contents."):(report.stage=="complete"?"The required files were installed and verified. No further update or repair is needed.":"Your installed version matches the latest release. No update or repair is needed.");
  if(!kb&&report.installedVersion!=report.latestVersion){value.Success=false;value.Title="Version could not be confirmed";value.Detail="Start a new check in the portal before making changes.";}
  return value;
 }
}
