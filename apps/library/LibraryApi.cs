using System.Text.Json;

namespace SnippetQuiz.Library;

public sealed record ApiResponse(int Status, string? ContentType = null, Stream? Content = null);

/// <summary>Lets the user choose files. Both methods return null when cancelled.</summary>
public interface IFileDialogs
{
    Task<string?> ChooseExportPathAsync(string suggestedName);
    Task<string?> ChooseImportFileAsync();
}

/// <summary>The interface's access to the library: plain requests under /api, answered inside the application.</summary>
public sealed class LibraryApi(QuizLibrary library, IFileDialogs dialogs)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { RespectNullableAnnotations = true, RespectRequiredConstructorParameters = true };
    private static readonly Dictionary<string, string> MediaTypes = new()
    {
        ["webp"] = "image/webp", ["png"] = "image/png", ["jpg"] = "image/jpeg",
    };

    private sealed record NewSet(string Name);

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
                    var extension = MediaTypes.FirstOrDefault(t => t.Value == contentType).Key ?? throw new InvalidQuizException("Unsupported media type");
                    return Ok(new { name = library.AddMedia(id, extension, body) });
                case ("GET", ["sets", var id, "media", var name]):
                    var content = library.OpenMedia(id, name);
                    return new ApiResponse(200, MediaTypes[Path.GetExtension(name)[1..]], content);
                case ("POST", ["sets", var id, "export"]):
                    var destination = await dialogs.ChooseExportPathAsync($"{id}.zip");
                    if (destination is not null) library.Export(id, destination);
                    return Ok(new { done = destination is not null });
                case ("POST", ["import"]):
                    var archive = await dialogs.ChooseImportFileAsync();
                    return Ok(new { set = archive is null ? null : library.Import(archive) });
                default: return new ApiResponse(404);
            }
        }
        catch (QuizNotFoundException e) { return Error(404, e); }
        catch (Exception e) when (e is InvalidQuizException or JsonException) { return Error(400, e); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or OperationCanceledException) { return Error(500, e); }
    }

    private static T Parse<T>(Stream body) => JsonSerializer.Deserialize<T>(body, Json) ?? throw new InvalidQuizException("Empty request");
    private static ApiResponse Ok(object value) => new(200, "application/json", new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(value, Json)));
    private static ApiResponse Error(int status, Exception e) =>
        new(status, "application/json", new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(new { error = e.Message }, Json)));
}
