using System;
using System.Drawing;
using System.Windows.Forms;
using System.Runtime.InteropServices;

// A quiet, flat progress rail. A moving rail means the file count is not known yet.
internal sealed class RaiderProgress:Control {
  readonly Timer animation=new Timer{Interval=35};int position;int progress=-1;
  internal int Value{get{return progress;}set{progress=Math.Max(-1,Math.Min(100,value));animation.Enabled=progress<0&&Visible;Invalidate();}}
  internal RaiderProgress(){DoubleBuffered=true;Size=new Size(560,10);AccessibleName="Task progress";animation.Tick+=(s,e)=>{position=(position+4)%Math.Max(1,Width+Width/3);Invalidate();};VisibleChanged+=(s,e)=>animation.Enabled=Visible&&progress<0;animation.Start();}
  protected override void OnPaint(PaintEventArgs e){base.OnPaint(e);using(var track=new SolidBrush(Color.FromArgb(222,226,217)))e.Graphics.FillRectangle(track,ClientRectangle);using(var fill=new SolidBrush(Color.FromArgb(67,81,59))){if(progress<0)e.Graphics.FillRectangle(fill,position-Width/3,0,Width/3,Height);else e.Graphics.FillRectangle(fill,0,0,Width*progress/100,Height);}}
  protected override void Dispose(bool disposing){if(disposing)animation.Dispose();base.Dispose(disposing);}
}
internal static class RaiderWindow {
  [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr window);
  internal static void Front(Form form){
    if(form.IsDisposed)return;
    form.WindowState=FormWindowState.Normal;form.TopMost=true;form.BringToFront();form.Activate();SetForegroundWindow(form.Handle);
    var timer=new Timer{Interval=900};timer.Tick+=(s,e)=>{timer.Stop();timer.Dispose();if(!form.IsDisposed)form.TopMost=false;};timer.Start();
  }
}
