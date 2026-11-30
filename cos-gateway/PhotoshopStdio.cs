using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

// Started by the Windows gallery gateway. Accepts data through the two stdio messages.
internal static class PhotoshopStdio {
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 65536 };

    [STAThread]
    static int Main() {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        object photoshop = null;
        try {
            var first = ReadCommand();
            if (!first.ContainsKey("op") || (string)first["op"] != "capture")
                throw new InvalidOperationException("未收到有效的 Photoshop 操作。");
            try { photoshop = Marshal.GetActiveObject("Photoshop.Application"); }
            catch (COMException) { throw new InvalidOperationException("请先打开 Photoshop 和目标文档，再点导入 PS。"); }
            string script;
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("photoshop.jsx"))
            using (var reader = new StreamReader(resource, Encoding.UTF8)) script = reader.ReadToEnd();
            var target = Invoke(photoshop, script, new Dictionary<string, object> { {"op", "capture"} });
            Write(target);
            if (!Convert.ToBoolean(target["ok"])) return 1;

            var next = ReadCommand();
            if (!next.ContainsKey("op") || (string)next["op"] != "place")
                throw new InvalidOperationException("未收到有效的原图数据。");
            var file = next["file"] as string;
            if (String.IsNullOrEmpty(file) || !Path.IsPathRooted(file) || file.StartsWith(@"\\") || !File.Exists(file))
                throw new InvalidOperationException("用于导入的原图文件不存在。");
            Write(Invoke(photoshop, script, new Dictionary<string, object> {
                {"op", "place"}, {"target", target}, {"file", file}, {"name", next["name"]}
            }));
            return 0;
        } catch (Exception error) {
            while (error is TargetInvocationException && error.InnerException != null) error = error.InnerException;
            Write(new { ok = false, error = error is COMException
                ? "Photoshop 暂时未响应。请关闭 PS 中的对话框，并确认与寻图使用同一 Windows 用户和权限。"
                : error.Message });
            return 1;
        } finally {
            if (photoshop != null && Marshal.IsComObject(photoshop)) Marshal.FinalReleaseComObject(photoshop);
        }
    }

    static Dictionary<string, object> ReadCommand() {
        var line = Console.ReadLine();
        if (String.IsNullOrEmpty(line) || line.Length > 8192) throw new InvalidOperationException("本机助手连接已结束。");
        return Json.Deserialize<Dictionary<string, object>>(line);
    }

    static Dictionary<string, object> Invoke(object photoshop, string script, Dictionary<string, object> command) {
        var data = Json.Serialize(command).Replace("\u2028", "\\u2028").Replace("\u2029", "\\u2029");
        var result = photoshop.GetType().InvokeMember("DoJavaScript",
            BindingFlags.InvokeMethod | BindingFlags.OptionalParamBinding, null, photoshop,
            new object[] { script + "\nXuntuPs(" + data + ");", Type.Missing, Type.Missing });
        return Json.Deserialize<Dictionary<string, object>>(Convert.ToString(result));
    }

    static void Write(object result) {
        Console.WriteLine(Json.Serialize(result));
        Console.Out.Flush();
    }
}
