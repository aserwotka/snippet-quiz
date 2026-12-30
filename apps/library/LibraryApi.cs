using System.Text.Json;

namespace SnippetQuiz.Library;

public sealed record ApiResponse(int Status, string? ContentType = null, Stream? Content = null, string? ContentRange = null)
{
    private const int MaxPart = 4 * 1024 * 1024;

    /// <summary>Answers a Range request, without which players cannot seek. Long films are sent in parts.</summary>
    public ApiResponse Slice(string? range)
    {
        if (Status != 200 || Content is not { CanSeek: true } || range is null) return this;
        using var content = Content;
        var match = System.Text.RegularExpressions.Regex.Match(range, @"\Abytes=(\d{1,18})-(\d{1,18})?\z");
        var start = match.Success ? long.Parse(match.Groups[1].Value) : long.MaxValue;
        if (start >= content.Length) return new ApiResponse(416, null, null, $"bytes */{content.Length}");
        var last = match.Groups[2].Success ? long.Parse(match.Groups[2].Value) : long.MaxValue;
        var end = Math.Min(Math.Min(last, content.Length - 1), start + MaxPart - 1);
        if (end < start) return new ApiResponse(416, null, null, $"bytes */{content.Length}");
        var part = new byte[end - start + 1];
        content.Position = start;
        content.ReadExactly(part);
        return new ApiResponse(206, ContentType, new MemoryStream(part), $"bytes {start}-{end}/{content.Length}");
    }
}

/// <summary>Lets the user choose files. All methods return null when cancelled.</summary>
public interface IFileDialogs
{
    Task<string?> ChooseExportPathAsync(string suggestedName);
    Task<string?> ChooseImportFileAsync();
    Task<string?> ChooseMediaFileAsync();
}

/// <summary>The interface's access to the library: plain requests under /api, answered inside the application.</summary>
public sealed class LibraryApi(QuizLibrary library, MediaSources sources, IFileDialogs dialogs)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { RespectNullableAnnotations = true, RespectRequiredConstructorParameters = true };
    private static readonly Dictionary<string, string> MediaTypes = new()
    {
        ["webp"] = "image/webp", ["png"] = "image/png", ["jpg"] = "image/jpeg", ["mp4"] = "video/mp4", ["m4a"] = "audio/mp4",
    };

    private sealed record NewSet(string Name);
    private sealed record SourcePath(string Path);
    private sealed record Cut(string Source, double Start, double End);

    /// <param name="path">Starts with "/api/"; still percent-encoded.</param>
    public async Task<ApiResponse> HandleAsync(string method, string path, string? contentType, Stream body)
    {
        var parts = path.Split('/', StringSplitOptions.RemoveEmptyEntries).Skip(1).Select(Uri.UnescapeDataString).ToArray();
        try
        {
            switch (method, parts)
            {
                case ("GET", ["sets"]): return Ok(library.List());
                case ("POST", ["sets"]): return Ok(library.Create(Parse<NewSet>(body).Name));
                case ("GET", ["sets", var id]): return Ok(library.Open(id));
                case ("PUT", ["sets", var id]): library.Save(id, Parse<QuizSet>(body)); return new ApiResponse(204);
                case ("DELETE", ["sets", var id]): library.Recycle(id); return new ApiResponse(204);
                case ("POST", ["sets", var id, "media"]):
                    var extension = MediaTypes.FirstOrDefault(t => t.Value == contentType && t.Value.StartsWith("image/", StringComparison.Ordinal)).Key ?? throw new InvalidQuizException("Unsupported media type");
                    return Ok(new { name = library.AddMedia(id, extension, body) });
                case ("GET", ["sets", var id, "media", var name]):
                    var content = library.OpenMedia(id, name);
                    return new ApiResponse(200, MediaTypes[Path.GetExtension(name)[1..]], content);
                case ("POST", ["sets", var id, "clips"]):
                    var cut = Parse<Cut>(body);
                    library.Open(id);
                    return Ok(new { name = await sources.CutAsync(cut.Source, cut.Start, cut.End, (type, file) => library.AddMedia(id, type, file)) });
                case ("POST", ["source"]):
                    var chosen = await dialogs.ChooseMediaFileAsync();
                    return Ok(new { source = chosen is null ? null : await sources.OpenAsync(chosen) });
                case ("POST", ["source", "open"]): return Ok(new { source = await sources.OpenAsync(Parse<SourcePath>(body).Path) });
                case ("POST", ["source", var id, "convert"]): await sources.ConvertAsync(id); return new ApiResponse(204);
                case ("GET", ["source", var id, "progress"]): return Ok(new { progress = sources.Progress(id) });
                case ("GET", ["source", var id, "media"]): return sources.OpenMedia(id);
                case ("DELETE", ["source", var id]): sources.Close(id); return new ApiResponse(204);
                case ("POST", ["sets", var id, "export"]):
                    var destination = await dialogs.ChooseExportPathAsync($"{id}.zip");
                    if (destination is not null) library.Export(id, destination);
                    return Ok(new { done = destination is not null });
                case ("POST", ["import"]):
                    var archive = await dialogs.ChooseImportFileAsync();
                    return Ok(new { set = archive is null ? null : library.Import(archive) });
                case ("GET", ["sessions"]): return Ok(library.Sessions.List());
                case ("GET", ["sessions", var id]): return Ok(library.Sessions.Open(id));
                case ("PUT", ["sessions", var id]): library.Sessions.Save(id, Parse<Session>(body)); return new ApiResponse(204);
                case ("DELETE", ["sessions", var id]): library.Sessions.Recycle(id); return new ApiResponse(204);
                default: return new ApiResponse(404);
            }
        }
        catch (QuizNotFoundException e) { return Error(404, e); }
        catch (Exception e) when (e is InvalidQuizException or JsonException) { return Error(400, e); }
        catch (MissingToolException e) { return Error(501, e); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or OperationCanceledException) { return Error(500, e); }
    }

    private static T Parse<T>(Stream body) => JsonSerializer.Deserialize<T>(body, Json) ?? throw new InvalidQuizException("Empty request");
    private static ApiResponse Ok(object value) => new(200, "application/json", new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(value, Json)));
    private static ApiResponse Error(int status, Exception e) =>
        new(status, "application/json", new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(new { error = e.Message }, Json)));
}
