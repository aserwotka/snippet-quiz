using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using SnippetQuiz.Library;

namespace SnippetQuiz;

/// <summary>
/// Answers all requests of the interface inside the application, so no network port is opened:
/// /api goes to the question set library, everything else is a file of the built interface.
/// </summary>
internal sealed class InterfaceServer(CoreWebView2Environment environment, LibraryApi api, string root)
{
    // ".example" is reserved, so the name never leaves this computer. HTTPS is required by WebRTC and encryption APIs.
    public const string Origin = "https://snippet-quiz.example/";

    private const string SecurityPolicy =
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' ws: wss:";

    private static readonly Dictionary<string, string> ContentTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8", [".js"] = "text/javascript; charset=utf-8", [".css"] = "text/css; charset=utf-8",
    };

    public void Attach(CoreWebView2 core)
    {
        core.AddWebResourceRequestedFilter($"{Origin}*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += OnRequested;
    }

    private async void OnRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs args)
    {
        var deferral = args.GetDeferral();
        ApiResponse response;
        try
        {
            var path = new Uri(args.Request.Uri).AbsolutePath;
            if (path.StartsWith("/api/", StringComparison.Ordinal))
            {
                var headers = args.Request.Headers;
                var type = headers.Contains("Content-Type") ? headers.GetHeader("Content-Type") : null;
                var range = headers.Contains("Range") ? headers.GetHeader("Range") : null;
                var method = args.Request.Method;
                // The request belongs to the window's thread; the disk work does not.
                var body = new MemoryStream();
                args.Request.Content?.CopyTo(body);
                body.Position = 0;
                response = await Task.Run(async () => (await api.HandleAsync(method, path, type, body)).Slice(range));
            }
            else response = ReadFile(path);
        }
        catch (Exception error)
        {
            Debug.WriteLine(error);
            response = new ApiResponse(500);
        }

        try
        {
            var headers = $"Content-Type: {response.ContentType ?? "text/plain"}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nAccept-Ranges: bytes\r\nContent-Security-Policy: {SecurityPolicy}";
            if (response.ContentRange is { } part) headers += $"\r\nContent-Range: {part}";
            args.Response = environment.CreateWebResourceResponse(response.Content, response.Status, response.Status < 400 ? "OK" : "Error", headers);
        }
        finally
        {
            deferral.Complete();
        }
    }

    private ApiResponse ReadFile(string path)
    {
        var file = Path.GetFullPath(Path.Combine(root, Uri.UnescapeDataString(path).TrimStart('/')));
        var allowed = file.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
        return allowed && File.Exists(file) && ContentTypes.TryGetValue(Path.GetExtension(file), out var type)
            ? new ApiResponse(200, type, new MemoryStream(File.ReadAllBytes(file)))
            : new ApiResponse(404);
    }
}
