using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Win32;

public class HelperSession {public string id,token,mode,version,variant,helperHash;}
public class HelperCommand {public string command,stage;}
public class HelperFile {public string url,sha256;public long size;}
internal sealed class CompanionApp:Form {
  [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern void ExitProcess(uint code);
  const string Origin="https://tpg-mods.pages.dev",Exe="TPG-Raider-Tools.exe";
  readonly Label status=new Label{AutoSize=true,MaximumSize=new Size(590,0),Text="Connecting to your portal task..."};
  readonly RaiderProgress progress=new RaiderProgress{Margin=new Padding(0,18,0,0)};
  readonly HttpClient http=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false});
  readonly string root,ticket,localId=Guid.NewGuid().ToString("N");
  HelperSession session;Manifest manifest;CompanionReport report;bool applying,closing;string job;
  CompanionApp(string root,string ticket,Action sessionEnded){
    this.root=root;this.ticket=ticket;Text="TPG Raider Updater Tool";Size=new Size(660,340);MinimumSize=Size;StartPosition=FormStartPosition.CenterScreen;Font=new Font("Segoe UI",10);BackColor=Color.FromArgb(247,246,242);
    var panel=new FlowLayoutPanel{Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,WrapContents=false,AutoScroll=true,Padding=new Padding(24)};
    panel.Controls.Add(new Label{Text="RAIDER / UPDATE AND KNEEBOARD TOOLS",AutoSize=true,Margin=new Padding(0,0,0,18),Font=new Font(Font,FontStyle.Bold)});panel.Controls.Add(status);
    panel.Controls.Add(progress);panel.Controls.Add(new Label{Text="Keep this window and the portal open until the task finishes.\nUse the buttons in the portal to review results and install.",AutoSize=true,Margin=new Padding(0,18,0,0)});Controls.Add(panel);
    http.Timeout=TimeSpan.FromMinutes(5);http.DefaultRequestHeaders.Add("Origin",Origin);http.DefaultRequestHeaders.UserAgent.ParseAdd("TPG-Raider-Tools/2.0");
    Shown+=async(s,e)=>{RaiderWindow.Front(this);Exception failure=null;try{await Run();}catch(Exception ex){failure=ex;}finally{sessionEnded();}if(failure!=null){Tell(failure.Message);progress.Visible=false;RaiderWindow.Front(this);if(session!=null)try{await Post(new CompanionReport{stage="failed",message=failure.Message,installedVersion=report==null?"Unknown":report.installedVersion,latestVersion=session.version,canRestore=report!=null&&report.canRestore,ack=true});}catch{}}};
    FormClosing+=(s,e)=>{if(applying&&!closing){e.Cancel=true;Tell("Wait for the verified installation or recovery to finish before closing.");}};
  }
  void Tell(string text){status.Text=text;}
  string Agent {get{return "/companion/agent/jobs/"+session.id;}}
  async Task<T> Api<T>(string path,object data=null){
    using(var request=new HttpRequestMessage(data==null?HttpMethod.Get:HttpMethod.Post,Origin+"/testing/api"+path)){
      if(session!=null)request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",session.token);
      if(data!=null)request.Content=new StringContent(Engine.Json().Serialize(data),Encoding.UTF8,"application/json");
      using(var response=await http.SendAsync(request)){
        var text=await response.Content.ReadAsStringAsync();if(!response.IsSuccessStatusCode){
          string message="The portal connection ended. Open the tool from the portal again.";try{var obj=Engine.Json().Deserialize<System.Collections.Generic.Dictionary<string,object>>(text);message=Convert.ToString(obj["error"]);}catch{}
          throw new Exception(message);
        }return Engine.Json().Deserialize<T>(text);
      }
    }
  }
  async Task Post(CompanionReport value){await Api<object>(Agent,value);}
  async Task<HelperFile> Source(string kind){return await Api<HelperFile>(Agent,new{download=kind});}
  string WorkerExe {get{return Engine.Target(root,CompanionWorker.Tools+"/"+Exe);}}
  async Task<CompanionReport> Worker(string command){
    Tell(command=="analyze"?"Preparing version and file comparison...":"Installing and verifying files. Please wait...");progress.Visible=true;progress.Value=-1;
    var progressFile=Engine.Target(job,"progress.json");if(File.Exists(progressFile))File.Delete(progressFile);
    var work=Task.Run(()=>RaiderSandbox.Run(root,WorkerExe,new[]{"--worker",localId,session.mode,command}));
    while(!work.IsCompleted){
      await Task.WhenAny(work,Task.Delay(120));
      if(IsDisposed)break;
      try{var count=Engine.Json().Deserialize<int[]>(File.ReadAllText(progressFile));if(count.Length==2&&count[1]>0){progress.Value=(int)(100L*count[0]/count[1]);Tell((command=="analyze"?"Preparing version and file comparison":"Checking installed files")+"\n"+count[0]+" of "+count[1]+" files checked");}}catch(IOException){}catch(ArgumentException){}catch(InvalidOperationException){}
    }
    int code=await work;progress.Value=100;
    var result=Engine.Target(job,"result.json");if(!File.Exists(result))throw new Exception("The restricted file worker could not start. No unrestricted fallback was used.");
    var value=Engine.Json().Deserialize<CompanionReport>(File.ReadAllText(result));
    if(code!=0&&value.stage!="failed")throw new Exception("The restricted worker stopped. Check the backup before trying again.");
    if(value.stage=="failed"&&report!=null){value.rows=report.rows;value.installedVersion=report.installedVersion;value.latestVersion=session.version;}
    return value;
  }
  async Task Download(HelperFile file,FileEntry entry,string destination,long archiveSize){
    if(!Regex.IsMatch(file.url??"",@"^/testing/api/companion/agent/jobs/[a-f0-9-]{36}/file/[a-f0-9-]{36}$"))throw new Exception("Invalid download authorization.");
    if(entry.compressedSize==0){File.WriteAllBytes(destination,new byte[0]);return;}
    using(var request=new HttpRequestMessage(HttpMethod.Get,Origin+file.url)){
      request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",session.token);request.Headers.Range=new RangeHeaderValue(entry.offset,entry.offset+entry.compressedSize-1);
      using(var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead)){
        var range=response.Content.Headers.ContentRange;
        if(response.StatusCode!=HttpStatusCode.PartialContent||range==null||range.From!=entry.offset||range.To!=entry.offset+entry.compressedSize-1||range.Length!=archiveSize)throw new Exception("Download Failed");
        using(var input=await response.Content.ReadAsStreamAsync())using(var output=File.Create(destination)){
          byte[] buffer=new byte[131072];long total=0;int count;
          while((count=await input.ReadAsync(buffer,0,buffer.Length))>0){total+=count;if(total>entry.compressedSize)throw new Exception("Download Failed");await output.WriteAsync(buffer,0,count);}
          if(total!=entry.compressedSize)throw new Exception("Download Failed");
        }
      }
    }
  }
  async Task Run(){
    string ownHash=Engine.Hash(Application.ExecutablePath);
    session=await Api<HelperSession>("/companion/agent/redeem",new{ticket,protocol=2,helperHash=ownHash});
    if(session.helperHash!=ownHash)throw new Exception("Download the current Raider helper from the portal before continuing.");
    if(!Regex.IsMatch(session.id??"","^[a-f0-9-]{36}$")||!Regex.IsMatch(session.token??"","^[A-Za-z0-9_-]{43}$")||!new[]{"mod","kneeboard"}.Contains(session.mode))throw new Exception("Invalid task authorization.");
    job=CompanionWorker.JobPath(root,localId);Directory.CreateDirectory(job);Directory.CreateDirectory(Engine.Target(job,"packed"));
    var source=await Source("manifest");
    if(source.size<=0||source.size>2*1024*1024||!Regex.IsMatch(source.url??"",@"^/testing/api/companion/agent/jobs/[a-f0-9-]{36}/file/[a-f0-9-]{36}$"))throw new Exception("Invalid manifest authorization.");
    using(var request=new HttpRequestMessage(HttpMethod.Get,Origin+source.url)){
      request.Headers.Authorization=new AuthenticationHeaderValue("Bearer",session.token);
      using(var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead)){
        if(!response.IsSuccessStatusCode)throw new Exception("Download Failed");
        using(var input=await response.Content.ReadAsStreamAsync())using(var output=File.Create(Engine.Target(job,"manifest.json"))){
          var bytes=new byte[32768];long total=0;int count;while((count=await input.ReadAsync(bytes,0,bytes.Length))>0){total+=count;if(total>source.size)throw new Exception("Invalid manifest size.");await output.WriteAsync(bytes,0,count);}if(total!=source.size)throw new Exception("Incomplete manifest.");
        }
      }
    }
    var manifestPath=Engine.Target(job,"manifest.json");if(Engine.Hash(manifestPath)!=source.sha256)throw new Exception("Release metadata checksum failed.");
    manifest=Engine.Verify(File.ReadAllText(manifestPath));
    if(manifest.version!=session.version||!String.Equals(manifest.variant??"Standard",session.variant,StringComparison.Ordinal))throw new Exception("Release version or variant does not match this task.");
    report=await Worker("analyze");await Post(report);Tell(report.message);progress.Visible=false;
    var end=DateTime.UtcNow.AddMinutes(40);
    while(!IsDisposed&&DateTime.UtcNow<end){
      await Task.Delay(3000);if(IsDisposed)return;
      var next=await Api<HelperCommand>(Agent);var command=next.command;if(String.IsNullOrEmpty(command))continue;
      if(command=="close"){closing=true;Close();return;}
      if(!new[]{"apply","add","overwrite","restore"}.Contains(command))throw new Exception("Unsupported portal action.");
      applying=true;Exception failure=null;
      try{
        Engine.DcsClosed();
        if(command!="restore"){
          var selected=CompanionWorker.Selected(manifest,session.mode,command,report);var managed=CompanionWorker.Managed(manifest,session.mode);
          if(selected.Count>0){
            var file=await Source(session.mode=="mod"?"update":"kneeboard");long archiveSize=session.mode=="mod"?manifest.archiveSize:manifest.kneeboard.archiveSize;
            if(file.size!=archiveSize)throw new Exception("Release archive does not match its signed metadata.");
            int completed=0;foreach(var entry in selected){
              string message="Downloading "+(++completed)+" of "+selected.Count+" required files...";Tell(message);progress.Visible=true;progress.Value=(int)(100L*(completed-1)/selected.Count);
              if(completed==1||completed%15==0)await Post(new CompanionReport{stage="downloading",message=message,installedVersion=report.installedVersion,latestVersion=manifest.version,canRestore=report.canRestore});
              int index=Array.FindIndex(managed,f=>f.path==entry.path);await Download(file,entry,Engine.Target(job,"packed/"+index+".bin"),archiveSize);
            }
          }
        }
        Engine.DcsClosed();await Post(new CompanionReport{stage="installing",message="Installing and verifying files...",installedVersion=report.installedVersion,latestVersion=manifest.version,canRestore=report.canRestore});
        report=await Worker(command);report.ack=true;await Post(report);Tell(report.message);progress.Visible=false;RaiderWindow.Front(this);
      }catch(Exception ex){failure=ex;Tell(ex.Message);progress.Visible=false;RaiderWindow.Front(this);report.stage="failed";report.message=ex.Message;report.ack=true;}
      finally{applying=false;}
      if(failure!=null)await Post(report);
    }
    Tell("This helper session has ended. Open the tool from the portal for another check.");
  }
  static string FindRoot(){
    string own=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    if(Path.GetFileName(own)==CompanionWorker.Tools)return RaiderSandbox.ValidateRaiderRoot(Path.GetDirectoryName(own));
    var known=SavedGames();var candidates=Directory.GetDirectories(known,"DCS*").Select(p=>Path.Combine(p,"Mods","aircraft","TPG_Raider_Drone")).Where(p=>File.Exists(Path.Combine(p,"entry.lua"))).ToArray();
    if(candidates.Length==1)return RaiderSandbox.ValidateRaiderRoot(candidates[0]);
    using(var picker=new FolderBrowserDialog{Description="Choose your DCS profile inside Saved Games. Raider will be found under Mods / aircraft.",SelectedPath=known}){
      if(picker.ShowDialog()!=DialogResult.OK)throw new Exception("Setup cancelled.");
      return RaiderSandbox.ValidateRaiderRoot(Path.Combine(picker.SelectedPath,"Mods","aircraft","TPG_Raider_Drone"));
    }
  }
  static string SavedGames(){
    // Reuse the exact known-folder resolver; no drive-wide search.
    return RaiderSandbox.SavedGamesPath();
  }
  static void Install(string root){
    Engine.DcsClosed();
    using(var preparing=new Form{Text="TPG Raider Updater Tool",Size=new Size(560,185),StartPosition=FormStartPosition.CenterScreen,ControlBox=false,Font=new Font("Segoe UI",10),BackColor=Color.FromArgb(247,246,242)}){
      var label=new Label{Dock=DockStyle.Top,Height=85,Padding=new Padding(22),Text="Preparing version and file comparison..."};var bar=new RaiderProgress{Location=new Point(24,100),Width=490};preparing.Controls.Add(label);preparing.Controls.Add(bar);preparing.Show();RaiderWindow.Front(preparing);Application.DoEvents();
      try{
        string target=CompanionSetup.PrepareAndCopy(root,Application.ExecutablePath,(done,total)=>{label.Text="Preparing version and file comparison\n"+done+" of "+total+" files prepared";bar.Value=total==0?-1:(int)(100L*done/total);Application.DoEvents();});
        using(var key=Registry.CurrentUser.CreateSubKey(@"Software\Classes\tpg-raider"))CompanionSetup.Register(key,target);
      }finally{preparing.Close();}
    }
  }
  static string Ticket(string[] args){
    return RaiderLaunchLink.Ticket(args,Application.ExecutablePath);
  }
  [STAThread] static int Main(string[] args){
    AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
    AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
    try{
      if(args.Length==4&&args[0]=="--worker"){
        var directory=AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');if(Path.GetFileName(directory)!=CompanionWorker.Tools)throw new Exception("Invalid helper location.");
        var workerRoot=Path.GetDirectoryName(directory);
        AppDomain.CurrentDomain.UnhandledException+=(s,e)=>{try{File.WriteAllText(Engine.Target(CompanionWorker.JobPath(workerRoot,args[1]),"worker-failure.txt"),Convert.ToString(e.ExceptionObject));}catch{}};
        int result=CompanionWorker.Run(Path.GetDirectoryName(directory),args[1],args[2],args[3]);
        // The short-lived worker has disposed all streams and written its result.
        // Avoid Framework TimerQueue finalizers, which fail during LPAC teardown.
        // This never converts an operation failure into a successful exit.
        ExitProcess(unchecked((uint)result));return result;
      }
#if TPG_SANDBOX_TESTS
      if(args.Length==6&&args[0]=="--test-worker")return CompanionWorker.Run(args[1],args[2],args[3],args[4]);
#endif
      if(RaiderSandbox.IsContained())throw new Exception("Invalid worker action.");
      ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
      if(CompanionUninstall.Link(args)){CompanionUninstall.Run();return 0;}
      var ticket=Ticket(args);
      var root=FindRoot();if(!File.Exists(Engine.Target(root,"entry.lua")))throw new Exception("Raider was not found. Install the full mod first.");
      using(var mutex=new Mutex(false,CompanionUninstall.MutexName(root))){
        bool owned=false;try{try{owned=mutex.WaitOne(8000);}catch(AbandonedMutexException){owned=true;}if(!owned)throw new Exception("Raider tools are already open. Finish or close the other helper window, then start a new check.");Install(root);if(ticket!=null)Application.Run(new CompanionApp(root,ticket,()=>{if(owned){mutex.ReleaseMutex();owned=false;}}));}finally{if(owned)mutex.ReleaseMutex();}
      }
      if(ticket==null)MessageBox.Show("Setup complete.\n\nReturn to the testing portal to start your mod or kneeboard check.\n\nThis setup works for both the mod and kneeboards.","TPG Raider Updater Tool",MessageBoxButtons.OK,MessageBoxIcon.Information,MessageBoxDefaultButton.Button1,MessageBoxOptions.DefaultDesktopOnly);
      return 0;
    }catch(Exception ex){if(!RaiderSandbox.IsContained())MessageBox.Show(ex.Message,"TPG Raider tools",MessageBoxButtons.OK,MessageBoxIcon.Information);return 1;}
  }
}
