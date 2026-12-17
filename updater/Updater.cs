using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class FileEntry { public string path; public string sha256; public long size; public long offset; public long compressedSize; public int method; }
public class ObsoleteEntry { public string path; public string[] hashes; }
public class KneeboardManifest { public long archiveSize; public FileEntry[] files; }
public class Manifest { public int format; public string version; public string variant; public string root; public long archiveSize; public FileEntry[] files; public ObsoleteEntry[] obsolete; public KneeboardManifest kneeboard; }
public class Envelope { public string payload; public string signature; }
public class Note { public string title; public string text; }
public class Release { public string version; public Note[] notes; }
public class Portal { public Release[] releases; }
public class Mod { public string id; public string name; public override string ToString() { return name; } }
public class ModList { public Mod[] mods; }
public class Grant { public string url; }
public class Login { public string csrf; }
public class Change { public string path; public bool existed; public bool remove; }
public class Journal { public string root; public string status; public List<Change> changes = new List<Change>(); }

internal static class Engine {
  [System.Runtime.InteropServices.DllImport("kernel32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode,SetLastError=true)] static extern bool MoveFileEx(string source,string target,uint flags);
  internal static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 }; }
  internal static string Hash(string file) { using (var s = File.OpenRead(file)) using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(s)).Replace("-", "").ToLowerInvariant(); }
  internal static string Target(string root, string relative) {
    if (String.IsNullOrEmpty(relative) || relative.Contains(":") || relative.Contains("\\") || relative.Split('/').Any(p => p == ".." || p == "." || p.Length == 0 || p.EndsWith(".") || p.EndsWith(" ") || Regex.IsMatch(p,@"^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)",RegexOptions.IgnoreCase) || p.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0)) throw new Exception("Unsafe release file path.");
    var prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
    var target = Path.GetFullPath(Path.Combine(prefix, relative.Replace('/', Path.DirectorySeparatorChar)));
    if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new Exception("Unsafe release file path.");
    // Validate the normal path first, then use Windows' extended form for I/O.
    // Transaction subfolders must not hit MAX_PATH on a relocated installation.
    if(target.Length>=240&&!target.StartsWith(@"\\?\",StringComparison.Ordinal))target=@"\\?\"+target;
    for (var current = target; !String.IsNullOrEmpty(current); current = Path.GetDirectoryName(current)) {
      if ((File.Exists(current) || Directory.Exists(current)) && (File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) throw new Exception("This folder contains a link or junction. Select a regular mod folder.");
    }
    return target;
  }
  internal static Manifest Verify(string envelopeText) {
    var envelope = Json().Deserialize<Envelope>(envelopeText);
    var payload = Convert.FromBase64String(envelope.payload);
    using (var rsa = new RSACryptoServiceProvider(new CspParameters(24))) {
      rsa.PersistKeyInCsp = false; rsa.FromXmlString(SigningKey.Xml);
      if (!rsa.VerifyData(payload, CryptoConfig.MapNameToOID("SHA256"), Convert.FromBase64String(envelope.signature))) throw new Exception("The release signature could not be verified.");
    }
    var manifest = Json().Deserialize<Manifest>(Encoding.UTF8.GetString(payload));
    if (manifest.format != 1 || !Regex.IsMatch(manifest.root ?? "", "^[A-Za-z0-9_-]+$") || manifest.files == null || manifest.files.Length == 0 || manifest.files.Length > 20000 || manifest.archiveSize <= 0) throw new Exception("Unsupported release manifest.");
    var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach (var f in manifest.files) {
      Target(Path.Combine(Path.GetTempPath(), "TPG-Manifest-Validation"), f.path);
      if (!paths.Add(f.path) || !Regex.IsMatch(f.sha256 ?? "", "^[a-f0-9]{64}$") || f.size < 0 || f.size > 10L * 1024 * 1024 * 1024 || f.compressedSize < 0 || f.offset < 0 || f.offset > manifest.archiveSize - f.compressedSize || (f.method != 0 && f.method != 8)) throw new Exception("Invalid release file information.");
    }
    foreach (var f in manifest.obsolete ?? new ObsoleteEntry[0]) { Target(Path.Combine(Path.GetTempPath(), "TPG-Manifest-Validation"), f.path); if (paths.Contains(f.path)) throw new Exception("Invalid obsolete file list."); }
    if(manifest.kneeboard!=null){
      var kb=manifest.kneeboard;var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      if(kb.archiveSize<=0||kb.files==null||kb.files.Length>500)throw new Exception("Invalid kneeboard manifest.");
      foreach(var f in kb.files){Target(Path.Combine(Path.GetTempPath(),"TPG-Manifest-Validation"),f.path);if(f.path.Contains("/")||!names.Add(f.path)||!Regex.IsMatch(f.sha256??"","^[a-f0-9]{64}$")||f.size<0||f.size>100*1024*1024||f.offset<0||f.compressedSize<0||f.offset>kb.archiveSize-f.compressedSize||(f.method!=0&&f.method!=8))throw new Exception("Invalid kneeboard page.");}
    }
    return manifest;
  }
  internal static void Decode(Stream compressed, FileEntry entry, string destination) {
    Directory.CreateDirectory(Path.GetDirectoryName(destination));
    using (var decoded = entry.method == 8 ? (Stream)new DeflateStream(compressed, CompressionMode.Decompress, true) : compressed)
    using (var output = File.Create(destination)) {
      var buffer = new byte[131072]; long total = 0; int count;
      while ((count = decoded.Read(buffer, 0, buffer.Length)) > 0) { total += count; if (total > entry.size) throw new Exception("Release file exceeded its expected size."); output.Write(buffer, 0, count); }
      if (total != entry.size) throw new Exception("Release file was incomplete.");
    }
    if (Hash(destination) != entry.sha256) throw new Exception("Release file checksum did not match. Your installation has not been changed.");
  }
  internal static void SaveJournal(string transaction, Journal journal) {
    var path = Path.Combine(transaction, "journal.json"); var temporary = path + ".new";
    using (var stream = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None)) {
      var bytes = Encoding.UTF8.GetBytes(Json().Serialize(journal)); stream.Write(bytes, 0, bytes.Length); stream.Flush(true);
    }
    // Same-volume atomic rename avoids ReplaceFile's request to merge file ACLs.
    // The contained worker is deliberately not granted permission to change ACLs.
    if(!MoveFileEx(temporary,path,1|8))throw new System.ComponentModel.Win32Exception();
  }
  internal static void Apply(string root, Manifest manifest, List<FileEntry> changed, string transaction, Action<string> progress, int failAfter = -1) {
    var journal = new Journal { root = Path.GetFullPath(root), status = "applying" };
    SaveJournal(transaction, journal);
    var changes = changed.Select(f => new Change { path = f.path }).ToList();
    foreach (var old in manifest.obsolete ?? new ObsoleteEntry[0]) {
      var path = Target(root, old.path);
      if (File.Exists(path) && (old.hashes ?? new string[0]).Contains(Hash(path))) changes.Add(new Change { path = old.path, remove = true });
    }
    try {
      int completed = 0;
      foreach (var change in changes) {
        var target = Target(root, change.path); var backup = Target(Path.Combine(transaction, "backup"), change.path);
        change.existed = File.Exists(target);
        if (change.existed) { Directory.CreateDirectory(Path.GetDirectoryName(backup)); File.Copy(target, backup, false); if (Hash(target) != Hash(backup)) throw new Exception("Could not verify the installation backup."); }
        journal.changes.Add(change); SaveJournal(transaction, journal);
        if(File.Exists(target)&&(File.GetAttributes(target)&FileAttributes.ReadOnly)!=0)File.SetAttributes(target,File.GetAttributes(target)&~FileAttributes.ReadOnly);
        if (change.remove) File.Delete(target);
        else { Directory.CreateDirectory(Path.GetDirectoryName(target)); File.Copy(Target(Path.Combine(transaction, "staged"), change.path), target, true); }
        if (failAfter >= 0 && ++completed == failAfter) throw new IOException("Injected test failure");
        progress(change.path);
      }
      journal.status = "complete"; SaveJournal(transaction, journal);
    } catch {
      try { Restore(transaction); } catch { throw new Exception("The update stopped and automatic recovery was incomplete. Use Restore previous files. Backup location: " + transaction); }
      throw;
    }
  }
  internal static void Restore(string transaction) {
    var journal = Json().Deserialize<Journal>(File.ReadAllText(Path.Combine(transaction, "journal.json")));
    foreach (var change in journal.changes.AsEnumerable().Reverse()) {
      var target = Target(journal.root, change.path);
      if(File.Exists(target)&&(File.GetAttributes(target)&FileAttributes.ReadOnly)!=0)File.SetAttributes(target,File.GetAttributes(target)&~FileAttributes.ReadOnly);
      if (change.existed) { var backup = Target(Path.Combine(transaction, "backup"), change.path); if (!File.Exists(backup)) throw new Exception("A backup file is missing."); Directory.CreateDirectory(Path.GetDirectoryName(target)); File.Copy(backup, target, true); }
      else if (File.Exists(target)) File.Delete(target);
    }
    journal.status = "restored"; SaveJournal(transaction, journal);
  }
  internal static void DcsClosed() { if (Process.GetProcessesByName("DCS").Length != 0) throw new Exception("Close DCS before changing mod files."); }
}

internal sealed class Updater : Form {
  const string Origin = "https://tpg-mods.pages.dev";
  readonly HttpClient http = new HttpClient(new HttpClientHandler { CookieContainer = new CookieContainer(), AllowAutoRedirect = false });
  readonly TextBox code = new TextBox { UseSystemPasswordChar = true, MaxLength = 128, Dock = DockStyle.Fill };
  readonly ComboBox mods = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Dock = DockStyle.Fill };
  readonly TextBox folder = new TextBox { Dock = DockStyle.Fill };
  readonly TextBox notes = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill, BackColor = Color.White, BorderStyle = BorderStyle.FixedSingle };
  readonly Label status = new Label { AutoSize = true, MaximumSize = new Size(850, 0), Text = "Sign in with your tester code to check your installation." };
  readonly Button signIn = Button("Sign in"), browse = Button("Choose folder"), check = Button("Check installation"), apply = Button("Install update"), restore = Button("Restore previous files");
  readonly ProgressBar bar = new ProgressBar { Dock = DockStyle.Fill };
  string csrf, root, transaction; Manifest manifest; List<FileEntry> changed; bool busy, closing; string checkedMod;
  static Button Button(string text) { return new Button { Text = text, AutoSize = true, Height = 36, Padding = new Padding(9, 5, 9, 5), FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(234, 236, 228) }; }
  static Label Label(string text) { return new Label { Text = text, AutoSize = true, Margin = new Padding(0, 12, 0, 5) }; }
  public Updater() {
    Text = "TPG Mod Updater"; MinimumSize = new Size(740, 680); Size = new Size(900, 760); StartPosition = FormStartPosition.CenterScreen; Font = new Font("Segoe UI", 10); BackColor = Color.FromArgb(247, 246, 242);
    http.Timeout = TimeSpan.FromMinutes(10); http.DefaultRequestHeaders.Add("Origin", Origin); http.DefaultRequestHeaders.UserAgent.ParseAdd("TPG-Mod-Updater/1.0");
    var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(24), ColumnCount = 1, RowCount = 12 };
    layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); for (int i=0; i<12; i++) layout.RowStyles.Add(new RowStyle(i==9?SizeType.Percent:SizeType.AutoSize,i==9?100:0));
    layout.Controls.Add(new Label { Text = "TPG  /  MOD UPDATER", AutoSize = true, ForeColor = Color.FromArgb(120, 80, 10), Font = new Font(Font, FontStyle.Bold), Margin = new Padding(0, 0, 0, 10) });
    layout.Controls.Add(Label("Tester code")); var login = new TableLayoutPanel { ColumnCount = 2, Dock = DockStyle.Top, AutoSize = true }; login.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100)); login.Controls.Add(code); login.Controls.Add(signIn); layout.Controls.Add(login);
    layout.Controls.Add(Label("Assigned mod")); layout.Controls.Add(mods); layout.Controls.Add(Label("Installed mod folder (the folder containing entry.lua)"));
    var pathRow = new TableLayoutPanel { ColumnCount = 2, Dock = DockStyle.Top, AutoSize = true }; pathRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100)); pathRow.Controls.Add(folder); pathRow.Controls.Add(browse); layout.Controls.Add(pathRow);
    layout.Controls.Add(check); layout.Controls.Add(status); layout.Controls.Add(notes); layout.Controls.Add(bar);
    var actions = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(0,8,0,0) }; actions.Controls.Add(apply); actions.Controls.Add(restore); layout.Controls.Add(actions); Controls.Add(layout);
    folder.Text = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Saved Games", "DCS", "Mods", "aircraft", "TPG_Raider_Drone");
    check.Enabled = apply.Enabled = restore.Enabled = mods.Enabled = false;
    signIn.Click += async (s,e) => await Run(async () => {
      var entered = code.Text; code.Clear(); var loginResult = await Api<Login>("/login", new { code = entered }); entered = null; csrf = loginResult.csrf;
      mods.Items.Clear(); foreach (var mod in (await Api<ModList>("/mods")).mods) mods.Items.Add(mod); mods.Enabled = mods.Items.Count > 0; if(mods.Items.Count > 0) mods.SelectedIndex=0; status.Text = mods.Items.Count == 0 ? "No mods are assigned to this code. Contact TPG." : "Signed in. Select your mod folder, then check the installation.";
    });
    browse.Click += (s,e) => { using(var picker = new FolderBrowserDialog { Description = "Select your installed mod folder containing entry.lua", SelectedPath = folder.Text }) if(picker.ShowDialog(this)==DialogResult.OK) folder.Text=picker.SelectedPath; };
    folder.TextChanged += (s,e) => { apply.Enabled = false; manifest = null; FindBackup(); };
    mods.SelectedIndexChanged += (s,e) => { apply.Enabled = false; manifest = null; };
    check.Click += async (s,e) => await Run(CheckInstallation);
    apply.Click += async (s,e) => await Run(Install);
    restore.Click += async (s,e) => await Run(async () => { Engine.DcsClosed(); if(MessageBox.Show(this,"Restore the files saved before the last update? Close DCS first.","Restore previous files",MessageBoxButtons.YesNo)!=DialogResult.Yes)return; await Task.Run(()=>Engine.Restore(transaction)); manifest=null; status.Text="Previous files restored. Check the installation again before updating."; });
    FormClosing += async (s,e) => {
      if(closing)return;
      e.Cancel=true;
      if(busy) { MessageBox.Show(this,"Wait for the current operation to finish before closing the updater."); return; }
      busy=true; Enabled=false;
      if(csrf!=null) { try { await Task.WhenAny(Api<object>("/logout",new {}),Task.Delay(3000)); } catch {} }
      csrf=null; http.Dispose(); closing=true; Close();
    };
  }
  async Task Run(Func<Task> action) {
    if(busy)return; busy=true; signIn.Enabled=check.Enabled=apply.Enabled=restore.Enabled=browse.Enabled=folder.Enabled=mods.Enabled=false; bar.Style=ProgressBarStyle.Marquee;
    try { await action(); } catch(Exception error) { status.Text=error.Message; MessageBox.Show(this,error.Message,"TPG Mod Updater",MessageBoxButtons.OK,MessageBoxIcon.Information); }
    finally { busy=false; signIn.Enabled=browse.Enabled=folder.Enabled=true; mods.Enabled=mods.Items.Count>0; check.Enabled=csrf!=null && mods.Items.Count>0; apply.Enabled=manifest!=null && changed!=null && changed.Count>0; bar.Style=ProgressBarStyle.Blocks; FindBackup(); }
  }
  async Task<T> Api<T>(string path, object body=null) {
    using(var request = new HttpRequestMessage(body==null?HttpMethod.Get:HttpMethod.Post,Origin+"/testing/api"+path)) {
      if(body!=null) { request.Content=new StringContent(Engine.Json().Serialize(body),Encoding.UTF8,"application/json"); if(csrf!=null)request.Headers.Add("X-Portal-CSRF",csrf); }
      using(var response=await http.SendAsync(request)) { if(!response.IsSuccessStatusCode) { if(response.StatusCode==HttpStatusCode.Unauthorized) { csrf=null;throw new Exception("Sign in failed or your session ended. Enter your code again."); } throw new Exception(path.Contains("downloads")?"Download Failed":"The portal request could not be completed."); } return Engine.Json().Deserialize<T>(await response.Content.ReadAsStringAsync()); }
    }
  }
  string ModId() { return ((Mod)mods.SelectedItem).id; }
  async Task CheckInstallation() {
    manifest=null; changed=null; root=Path.GetFullPath(folder.Text); var modId=ModId();
    if(!File.Exists(Path.Combine(root,"entry.lua"))) throw new Exception("Choose the installed mod folder containing entry.lua. Use Download full mod in the portal for a new installation.");
    var portal=await Api<Portal>("/portal?mod="+Uri.EscapeDataString(modId)); if(portal.releases.Length==0) throw new Exception("No release has been published for this mod.");
    var latest=portal.releases[0]; var match=Regex.Match(File.ReadAllText(Path.Combine(root,"entry.lua")),"version\\s*=\\s*[\"']([^\"']+)[\"']"); var installed=match.Success?match.Groups[1].Value:"Unknown";
    int behind=Array.FindIndex(portal.releases,r=>r.version==installed);
    var report=new StringBuilder(); report.AppendLine("Installed version: "+installed); report.AppendLine("Latest version: "+latest.version); report.AppendLine(behind>=0 ? (behind==0?"Your version is current.":behind+" release"+(behind==1?"":"s")+" behind.") : "This installed version is outside the recorded release history; the number behind is unknown."); report.AppendLine();
    foreach(var release in portal.releases.Take(behind>0?behind:(behind==0?1:portal.releases.Length))) { report.AppendLine("Version "+release.version); foreach(var note in release.notes??new Note[0]) { report.AppendLine(note.title); report.AppendLine(note.text); } report.AppendLine(); }
    notes.Text=report.ToString(); status.Text="Checking installed files...";
    var grant=await Api<Grant>("/downloads/request",new { kind="manifest",modId=modId }); string envelope;
    using(var response=await http.GetAsync(Origin+grant.url)) { if(!response.IsSuccessStatusCode)throw new Exception("Download Failed"); envelope=await response.Content.ReadAsStringAsync(); }
    var candidate=Engine.Verify(envelope); if(candidate.version!=latest.version || !String.Equals(Path.GetFileName(root.TrimEnd('\\')),candidate.root,StringComparison.OrdinalIgnoreCase)) throw new Exception("The selected folder or release does not match this mod.");
    var pending=await Task.Run(()=>candidate.files.Where(f=>{ var p=Engine.Target(root,f.path); return !File.Exists(p)||new FileInfo(p).Length!=f.size||Engine.Hash(p)!=f.sha256; }).ToList());
    manifest=candidate; changed=pending; checkedMod=modId;
    notes.AppendText("Files to replace or repair: "+changed.Count+Environment.NewLine+"Download needed: "+(changed.Sum(f=>f.compressedSize)/1048576d).ToString("0.0")+" MB"+Environment.NewLine+"Custom files and saved LiDAR captures are preserved. Files supplied by the release are replaced after backup.");
    status.Text=changed.Count==0?"All managed files match the latest release.":"Check complete. Close DCS, then select Install update.";
  }
  string BackupPointer() {
    var dir=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"TPGMods","Updater"); Directory.CreateDirectory(dir);
    using(var hash=SHA256.Create()) return Path.Combine(dir,BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(folder.Text).ToLowerInvariant()))).Replace("-","")+".json");
  }
  void FindBackup() {
    if(busy)return; restore.Enabled=false;
    try { var pointer=BackupPointer(); if(File.Exists(pointer)) { var path=File.ReadAllText(pointer); var journal=Path.Combine(path,"journal.json"); if(File.Exists(journal) && Engine.Json().Deserialize<Journal>(File.ReadAllText(journal)).status!="restored") { transaction=path;restore.Enabled=true; } } } catch {}
  }
  async Task Install() {
    Engine.DcsClosed(); if(manifest==null || checkedMod!=ModId())throw new Exception("Check the installation again.");
    var pointer=BackupPointer();
    if(File.Exists(pointer)) { var old=File.ReadAllText(pointer); if(File.Exists(Path.Combine(old,"journal.json")) && Engine.Json().Deserialize<Journal>(File.ReadAllText(Path.Combine(old,"journal.json"))).status=="applying")throw new Exception("A previous update was interrupted. Use Restore previous files before trying again."); }
    transaction=Path.Combine(Path.GetDirectoryName(pointer),"Backups",DateTime.UtcNow.ToString("yyyyMMdd-HHmmss")+"-"+Guid.NewGuid().ToString("N")); Directory.CreateDirectory(transaction);
    var grant=await Api<Grant>("/downloads/request",new {kind="update",modId=checkedMod});
    int completed=0;
    foreach(var entry in changed) {
      status.Text="Downloading "+(++completed)+" of "+changed.Count+" changed files...";
      var compressed=Path.Combine(transaction,"compressed.part");
      if(entry.compressedSize>0) {
        using(var request=new HttpRequestMessage(HttpMethod.Get,Origin+grant.url)) {
          request.Headers.Range=new RangeHeaderValue(entry.offset,entry.offset+entry.compressedSize-1);
          using(var response=await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead)) {
            var range=response.Content.Headers.ContentRange;
            if(response.StatusCode!=HttpStatusCode.PartialContent || range==null || range.From!=entry.offset || range.To!=entry.offset+entry.compressedSize-1 || range.Length!=manifest.archiveSize)throw new Exception("Download Failed");
            using(var input=await response.Content.ReadAsStreamAsync())using(var output=File.Create(compressed)) { var buffer=new byte[131072]; long received=0; int count; while((count=await input.ReadAsync(buffer,0,buffer.Length))>0) { received+=count;if(received>entry.compressedSize)throw new Exception("Download Failed");await output.WriteAsync(buffer,0,count); } if(received!=entry.compressedSize)throw new Exception("Download Failed"); }
          }
        }
      } else File.WriteAllBytes(compressed,new byte[0]);
      await Task.Run(()=>{using(var stream=File.OpenRead(compressed))Engine.Decode(stream,entry,Engine.Target(Path.Combine(transaction,"staged"),entry.path));});
      File.Delete(compressed);
    }
    Engine.DcsClosed(); File.WriteAllText(pointer,transaction); status.Text="Installing verified files and saving backups...";
    await Task.Run(()=>Engine.Apply(root,manifest,changed,transaction,p=>{}));
    var failed=await Task.Run(()=>manifest.files.Any(f=>Engine.Hash(Engine.Target(root,f.path))!=f.sha256));
    if(failed) { await Task.Run(()=>Engine.Restore(transaction)); throw new Exception("The final installation check failed. Previous files were restored."); }
    status.Text="Update complete. Installed version "+manifest.version+". Backups are available using Restore previous files."; changed.Clear();
  }
  [STAThread] static int Main(string[] args) {
    if(args.Length>0 && args[0]=="--self-test") { try { SelfTest.Run(args[1],args[2],args[3]);return 0; }catch(Exception error){File.WriteAllText(Path.Combine(args[3],"failure.txt"),error.ToString());return 1;} }
    ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12; Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false); Application.Run(new Updater());return 0;
  }
}

internal static class SelfTest {
  internal static void Run(string manifestPath,string archivePath,string testRoot) {
    Directory.CreateDirectory(testRoot); var manifest=Engine.Verify(File.ReadAllText(manifestPath));
    bool traversalRejected=false;try{Engine.Target(testRoot,"../escape.dll");}catch{traversalRejected=true;} if(!traversalRejected)throw new Exception("Traversal was accepted");
    var envelope=Engine.Json().Deserialize<Envelope>(File.ReadAllText(manifestPath));var payload=Convert.FromBase64String(envelope.payload);payload[0]^=1;envelope.payload=Convert.ToBase64String(payload);bool signatureRejected=false;try{Engine.Verify(Engine.Json().Serialize(envelope));}catch{signatureRejected=true;}if(!signatureRejected)throw new Exception("Tampered manifest accepted");
    var selected=manifest.files.Where(f=>f.path=="entry.lua"||f.path.EndsWith(".dll",StringComparison.OrdinalIgnoreCase)).OrderBy(f=>f.path=="entry.lua"?0:1).Take(4).ToList();
    var transaction=Path.Combine(testRoot,"transaction");var installed=Path.Combine(testRoot,manifest.root);Directory.CreateDirectory(transaction);Directory.CreateDirectory(installed);
    foreach(var f in selected) { using(var archive=File.OpenRead(archivePath)) { archive.Position=f.offset; var bytes=new byte[(int)f.compressedSize];int read=0,count;while(read<bytes.Length&&(count=archive.Read(bytes,read,bytes.Length-read))>0)read+=count;using(var stream=new MemoryStream(bytes))Engine.Decode(stream,f,Engine.Target(Path.Combine(transaction,"staged"),f.path)); } }
    File.WriteAllText(Path.Combine(installed,"entry.lua"),"original file");File.WriteAllText(Path.Combine(installed,"custom-capture.txt"),"preserve me");
    var subset=new Manifest{files=selected.ToArray(),obsolete=new ObsoleteEntry[0]};bool failed=false;try{Engine.Apply(installed,subset,selected,transaction,p=>{},1);}catch(IOException){failed=true;}if(!failed||File.ReadAllText(Path.Combine(installed,"entry.lua"))!="original file")throw new Exception("Rollback failed");
    var transaction2=Path.Combine(testRoot,"transaction2");Directory.CreateDirectory(transaction2);foreach(var f in selected){var path=Engine.Target(Path.Combine(transaction2,"staged"),f.path);Directory.CreateDirectory(Path.GetDirectoryName(path));File.Copy(Engine.Target(Path.Combine(transaction,"staged"),f.path),path);}
    Engine.Apply(installed,subset,selected,transaction2,p=>{});foreach(var f in selected)if(Engine.Hash(Engine.Target(installed,f.path))!=f.sha256)throw new Exception("Installed content mismatch");if(File.ReadAllText(Path.Combine(installed,"custom-capture.txt"))!="preserve me")throw new Exception("Custom file changed");Engine.Restore(transaction2);if(File.ReadAllText(Path.Combine(installed,"entry.lua"))!="original file")throw new Exception("Manual restore failed");
    File.WriteAllText(Path.Combine(testRoot,"result.json"),"{\"passed\":true,\"signatureAndTamper\":true,\"pathTraversal\":true,\"rangeExtraction\":true,\"rollback\":true,\"restore\":true,\"customFilesPreserved\":true}");
  }
}
