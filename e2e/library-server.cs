#:project ../apps/library/SnippetQuiz.Library.csproj
#:property PublishAot=false
// Serves the Game Master's interface and the real question set library over HTTP, for tests without a window.
// Usage: dotnet run e2e/library-server.cs <port> <folder with sets> <folder with the interface> <file>
// "Choosing" a file returns the path currently written in <file>. Never used by the application itself.
using System.Net;
using SnippetQuiz.Library;

var (port, sets, root, chosen) = (args[0], args[1], Path.GetFullPath(args[2]), args[3]);
using var sources = new MediaSources(Path.Combine(sets, "..", "temp"));
var library = new QuizLibrary(sets, _ => throw new IOException("Removing is not supported here"));
var api = new LibraryApi(library, sources, new Dialogs(chosen));
var types = new Dictionary<string, string> { [".html"] = "text/html; charset=utf-8", [".js"] = "text/javascript", [".css"] = "text/css" };

using var listener = new HttpListener();
listener.Prefixes.Add($"http://localhost:{port}/");
listener.Start();
Console.WriteLine("ready");
while (true) _ = AnswerAsync(await listener.GetContextAsync());

async Task AnswerAsync(HttpListenerContext context)
{
    var (request, response) = (context.Request, context.Response);
    try
    {
        var path = request.Url!.AbsolutePath;
        ApiResponse answer;
        if (path.StartsWith("/api/"))
        {
            var body = new MemoryStream();
            await request.InputStream.CopyToAsync(body);
            body.Position = 0;
            answer = (await api.HandleAsync(request.HttpMethod, path, request.ContentType, body)).Slice(request.Headers["Range"]);
        }
        else
        {
            var file = Path.GetFullPath(Path.Combine(root, path == "/" ? "index.html" : path.TrimStart('/')));
            answer = file.StartsWith(root) && File.Exists(file) ? new ApiResponse(200, types.GetValueOrDefault(Path.GetExtension(file)), File.OpenRead(file)) : new ApiResponse(404);
        }
        response.StatusCode = answer.Status;
        response.ContentType = answer.ContentType;
        response.Headers["Accept-Ranges"] = "bytes";
        if (answer.ContentRange is not null) response.Headers["Content-Range"] = answer.ContentRange;
        if (answer.Content is { } content) using (content) await content.CopyToAsync(response.OutputStream);
        response.Close();
    }
    catch (Exception e) when (e is HttpListenerException or IOException) { response.Abort(); /* the browser stopped reading */ }
}

sealed class Dialogs(string file) : IFileDialogs
{
    public Task<string?> ChooseExportPathAsync(string suggestedName) => Task.FromResult<string?>(null);
    public Task<string?> ChooseImportFileAsync() => Task.FromResult<string?>(null);
    public async Task<string?> ChooseMediaFileAsync() => (await File.ReadAllTextAsync(file)).Trim();
}
