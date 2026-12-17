using System;
using System.Drawing;
using System.Reflection;
using System.Windows.Forms;
internal sealed class CompanionHelp:Form {
 internal CompanionHelp(){
  Text="Help · TPG Raider Updater Tool";Size=new Size(800,820);MinimumSize=new Size(620,500);StartPosition=FormStartPosition.CenterParent;Font=new Font("Segoe UI",11);BackColor=Color.FromArgb(247,246,242);
  var body=new FlowLayoutPanel{Dock=DockStyle.Fill,AutoScroll=true,FlowDirection=FlowDirection.TopDown,WrapContents=false,Padding=new Padding(24)};Controls.Add(body);
  body.Controls.Add(new Label{Text="Raider Updater · step by step",AutoSize=true,Font=new Font(Font.FontFamily,20,FontStyle.Bold),Margin=new Padding(0,0,0,18)});
  Step(body,1,"Download and open the tool","Close DCS. First use or a tool update: close older tool windows, download TPG Raider Updater Tool.exe from the portal, then open it.",null,RectangleF.Empty);
  Step(body,2,"If Windows warns you: More info","For the tool downloaded from this portal, click More info below the warning text.","windows-more-info",new RectangleF(.131f,.301f,.135f,.048f));
  Step(body,3,"Check the filename, then Run anyway","Check that the app is TPG Raider Updater Tool.exe. Click Run anyway at the bottom. Only do this step if Windows showed the warning.","windows-run-anyway",new RectangleF(.517f,.854f,.175f,.075f));
  Step(body,4,"If asked, select your DCS profile","Select DCS (or your DCS profile) inside Saved Games, then click OK. Select the DCS folder itself, not one of its subfolders.","choose-dcs-profile",new RectangleF(.547f,.859f,.165f,.049f));
  Step(body,5,"Start the check and wait","If you see Setup complete, click OK. Return to the portal and click Start Raider Update or Start Kneeboard Check. Allow the browser to open the tool if asked. Keep this window open while the progress bar runs.","checking-files",RectangleF.Empty);
  Step(body,6,"Read the result, then close","Green check: the mod needs no update or repair. Click Close.\n\nUpdate or repair needed: click Apply update or repair at the top of the portal dialog. Keep the tool open until the green completion result, then click Close.\n\nKneeboards: Add missing filenames keeps existing pages. Overwrite current-release pages replaces the release’s pages and keeps other custom pages.","finished-result",new RectangleF(.044f,.804f,.196f,.104f));
  var done=new Button{Text="Close Help",AutoSize=true,Padding=new Padding(16,8,16,8),BackColor=Color.FromArgb(67,81,59),ForeColor=Color.White,FlatStyle=FlatStyle.Flat,Margin=new Padding(0,18,0,24)};done.Click+=(s,e)=>Close();body.Controls.Add(done);
 }
 static void Step(FlowLayoutPanel body,int number,string title,string text,string image,RectangleF target){
  body.Controls.Add(new Label{Text=number+". "+title,AutoSize=true,MaximumSize=new Size(680,0),Font=new Font("Segoe UI",15,FontStyle.Bold),ForeColor=Color.FromArgb(53,68,43),Margin=new Padding(0,24,0,8)});
  body.Controls.Add(new Label{Text=text,AutoSize=true,MaximumSize=new Size(680,0),Margin=new Padding(0,0,0,16)});
  if(image==null)return;
  using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("help."+image+".png")){
   if(stream==null)return;Bitmap photo;using(var loaded=Image.FromStream(stream))photo=new Bitmap(loaded);var picture=new PictureBox{Image=photo,SizeMode=PictureBoxSizeMode.Zoom,Width=620,Height=(int)(620.0*photo.Height/photo.Width),Margin=new Padding(0,0,0,18)};
   picture.Paint+=(s,e)=>{using(var badge=new SolidBrush(Color.FromArgb(67,81,59)))e.Graphics.FillEllipse(badge,10,10,34,34);using(var font=new Font("Segoe UI",16,FontStyle.Bold))using(var ink=new SolidBrush(Color.White))e.Graphics.DrawString(number.ToString(),font,ink,17,12);if(target.Width>0)using(var pen=new Pen(Color.FromArgb(239,182,33),4))e.Graphics.DrawRectangle(pen,target.X*picture.Width,target.Y*picture.Height,target.Width*picture.Width,target.Height*picture.Height);};
   picture.Disposed+=(s,e)=>photo.Dispose();body.Controls.Add(picture);
  }
 }
}
