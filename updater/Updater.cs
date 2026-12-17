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
      journal.status = "verifying"; SaveJournal(transaction, journal);
    } catch {
      try { Recover(transaction); } catch { throw new Exception("The update stopped and automatic recovery was incomplete. Close the tool and start a new check to recover. Temporary files: " + transaction); }
      throw;
    }
  }
  internal static void Recover(string transaction) {
    var journal = Json().Deserialize<Journal>(File.ReadAllText(Path.Combine(transaction, "journal.json")));
    foreach (var change in journal.changes.AsEnumerable().Reverse()) {
      var target = Target(journal.root, change.path);
      if(File.Exists(target)&&(File.GetAttributes(target)&FileAttributes.ReadOnly)!=0)File.SetAttributes(target,File.GetAttributes(target)&~FileAttributes.ReadOnly);
      if (change.existed) { var backup = Target(Path.Combine(transaction, "backup"), change.path); if (!File.Exists(backup)) throw new Exception("A temporary recovery file is missing."); Directory.CreateDirectory(Path.GetDirectoryName(target)); if(!File.Exists(target)||Hash(target)!=Hash(backup))File.Copy(backup, target, true); }
      else if (File.Exists(target)) File.Delete(target);
    }
    journal.status = "recovered"; SaveJournal(transaction, journal);
  }
  internal static void DcsClosed() { if (Process.GetProcessesByName("DCS").Length != 0) throw new Exception("Close DCS before changing mod files."); }
}
