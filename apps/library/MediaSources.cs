using System.Collections.Concurrent;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.Json;

namespace SnippetQuiz.Library;

/// <param name="Kind">"video" or "audio".</param>
/// <param name="Playable">False when a browser cannot show the file and it has to be converted for the preview.</param>
public sealed record MediaSource(string Id, string Path, string Name, string Kind, double Duration, bool Playable);

/// <summary>
/// Films and recordings opened in the editor. Original files are only read. Uses FFmpeg, a separate program
/// found next to the application (folder "ffmpeg") or in PATH.
/// </summary>
/// <param name="workFolder">For temporary files; each is erased when no longer needed.</param>
public sealed class MediaSources(string workFolder) : IDisposable
{
    public const double MaxFragmentSeconds = 120;

    private static readonly Dictionary<string, string> PlayableTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".mp4"] = "video/mp4", [".m4v"] = "video/mp4", [".webm"] = "video/webm", [".mp3"] = "audio/mpeg",
        [".m4a"] = "audio/mp4", [".wav"] = "audio/wav", [".flac"] = "audio/flac", [".ogg"] = "audio/ogg", [".opus"] = "audio/ogg",
    };
    private static readonly string[] PlayableVideo = ["h264", "vp8", "vp9", "av1"];
    private static readonly string[] PlayableAudio = ["aac", "mp3", "opus", "vorbis", "flac", "pcm_s16le"];

    private sealed class Source(MediaSource info, bool copyVideo)
    {
        public MediaSource Info { get; } = info;
        public bool CopyVideo { get; } = copyVideo;
        public CancellationTokenSource Closed { get; } = new();
        public string? Converted;
        public double Progress;
    }

    private readonly ConcurrentDictionary<string, Source> _open = new();

    /// <summary>Checks a file and makes it available under an id until <see cref="Close"/>.</summary>
    public async Task<MediaSource> OpenAsync(string path)
    {
        if (!Path.IsPathFullyQualified(path) || !File.Exists(path)) throw new QuizNotFoundException("No such file");
        var output = await RunAsync("ffprobe", [.. Input(path), "-show_entries", "format=duration:stream=codec_type,codec_name,pix_fmt:stream_disposition=attached_pic", "-of", "json"], null, default);
        using var json = JsonDocument.Parse(output);
        string? video = null, pixels = null, audio = null;
        foreach (var stream in json.RootElement.GetProperty("streams").EnumerateArray())
        {
            string? Text(string name) => stream.TryGetProperty(name, out var value) ? value.GetString() : null;
            // A cover picture in a music file is not a film.
            var cover = stream.TryGetProperty("disposition", out var d) && d.TryGetProperty("attached_pic", out var a) && a.GetInt32() == 1;
            if (Text("codec_type") == "video" && !cover && video is null) (video, pixels) = (Text("codec_name") ?? "unknown", Text("pix_fmt"));
            if (Text("codec_type") == "audio") audio ??= Text("codec_name") ?? "unknown";
        }
        if (video is null && audio is null) throw new InvalidQuizException("No video or sound in the file");
        if (!json.RootElement.TryGetProperty("format", out var format) || !format.TryGetProperty("duration", out var length)
            || !double.TryParse(length.GetString(), CultureInfo.InvariantCulture, out var duration) || duration < 0.2)
            throw new InvalidQuizException("Unknown duration");

        var goodVideo = video is null || PlayableVideo.Contains(video) && pixels is "yuv420p" or "yuvj420p";
        var playable = PlayableTypes.ContainsKey(Path.GetExtension(path)) && goodVideo && (audio is null || PlayableAudio.Contains(audio));
        var info = new MediaSource(Guid.NewGuid().ToString("N"), path, Path.GetFileName(path), video is null ? "audio" : "video", duration, playable);
        _open[info.Id] = new Source(info, video == "h264" && goodVideo);
        return info;
    }

    public ApiResponse OpenMedia(string id)
    {
        var source = Find(id);
        var path = source.Converted ?? source.Info.Path;
        var type = PlayableTypes.GetValueOrDefault(Path.GetExtension(path), "application/octet-stream");
        return new ApiResponse(200, type, new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
    }

    public double Progress(string id) => Find(id).Progress;

    /// <summary>Creates a temporary copy that a browser can play, used only for choosing fragments.</summary>
    public async Task ConvertAsync(string id)
    {
        var source = Find(id);
        if (source.Converted is not null) return;
        var isVideo = source.Info.Kind == "video";
        var target = TemporaryFile(isVideo ? ".mp4" : ".m4a");
        // Copying the picture, when possible, takes seconds instead of minutes.
        string[] picture = !isVideo ? ["-vn"] : source.CopyVideo ? ["-map", "0:V:0", "-c:v", "copy"]
            : ["-map", "0:V:0", "-vf", "scale=-2:'min(480,ih)',format=yuv420p", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28", "-g", "48"];
        try
        {
            await RunAsync("ffmpeg", [.. Input(source.Info.Path), "-map", "0:a:0?", .. picture, "-c:a", "aac", "-b:a", "128k", "-ac", "2",
                "-sn", "-dn", "-movflags", "+faststart", "-progress", "pipe:1", "-y", target], line =>
            {
                if (line.StartsWith("out_time_us=", StringComparison.Ordinal) && long.TryParse(line["out_time_us=".Length..], out var done))
                    source.Progress = Math.Clamp(done / 1e6 / source.Info.Duration, 0, 1);
            }, source.Closed.Token);
            source.Converted = target;
            // Closed at the last moment.
            if (source.Closed.IsCancellationRequested) await EraseAsync(target);
        }
        catch
        {
            await EraseAsync(target);
            throw;
        }
    }

    /// <summary>Cuts a fragment into a small file playable in every browser and passes it to <paramref name="store"/>.</summary>
    public async Task<string> CutAsync(string id, double start, double end, Func<string, Stream, string> store)
    {
        var source = Find(id);
        if (!(start >= 0 && end - start is >= 0.2 and <= MaxFragmentSeconds + 0.01 && end <= source.Info.Duration + 0.5))
            throw new InvalidQuizException("Invalid fragment");
        var isVideo = source.Info.Kind == "video";
        var extension = isVideo ? "mp4" : "m4a";
        var target = TemporaryFile($".{extension}");
        static string Seconds(double value) => value.ToString("0.###", CultureInfo.InvariantCulture);
        string[] picture = !isVideo ? ["-vn"] : ["-map", "0:V:0",
            "-vf", "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p", "-fpsmax", "30",
            "-c:v", "libx264", "-preset", "medium", "-crf", "25", "-maxrate", "2M", "-bufsize", "4M"];
        try
        {
            // Without metadata: a title would give the answer away.
            await RunAsync("ffmpeg", ["-ss", Seconds(start), "-t", Seconds(end - start), .. Input(source.Info.Path), "-map", "0:a:0?", .. picture,
                "-c:a", "aac", "-b:a", "160k", "-ac", "2", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-y", target],
                null, source.Closed.Token);
            using var result = File.OpenRead(target);
            return store(extension, result);
        }
        finally
        {
            await EraseAsync(target);
        }
    }

    public void Close(string id)
    {
        if (!_open.TryRemove(id, out var source)) return;
        source.Closed.Cancel();
        if (source.Converted is { } file) _ = EraseAsync(file);
    }

    public void Dispose()
    {
        foreach (var id in _open.Keys) Close(id);
    }

    private Source Find(string id) => _open.TryGetValue(id, out var source) ? source : throw new QuizNotFoundException("The file is not open");

    private string TemporaryFile(string extension)
    {
        Directory.CreateDirectory(workFolder);
        return Path.Combine(workFolder, $"{Guid.NewGuid():N}{extension}");
    }

    /// <summary>Used only for files created by this class.</summary>
    private static async Task EraseAsync(string file)
    {
        // Windows may keep a file locked for a moment after the program that wrote it was stopped.
        for (var i = 0; i < 20; i++)
        {
            try { File.Delete(file); return; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Debug.WriteLine(e); }
            await Task.Delay(100);
        }
    }

    // Only local files: a playlist must not make FFmpeg download anything.
    private static string[] Input(string path) => ["-protocol_whitelist", "file", "-i", $"file:{path}"];

    private static async Task<string> RunAsync(string tool, string[] arguments, Action<string>? onLine, CancellationToken cancellation)
    {
        var bundled = Path.Combine(AppContext.BaseDirectory, "ffmpeg", $"{tool}.exe");
        var start = new ProcessStartInfo(File.Exists(bundled) ? bundled : tool)
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
        };
        foreach (var argument in (string[])["-v", "error", "-hide_banner", .. tool == "ffmpeg" ? ["-nostdin"] : Array.Empty<string>(), .. arguments]) start.ArgumentList.Add(argument);

        using var process = new Process { StartInfo = start };
        try { process.Start(); }
        catch (Win32Exception e) { throw new MissingToolException($"Cannot start {tool}", e); }
        // The game and Discord matter more than converting a film.
        try { process.PriorityClass = ProcessPriorityClass.BelowNormal; } catch (InvalidOperationException) { /* already finished */ }
        using var stop = cancellation.Register(() => { try { process.Kill(); } catch (InvalidOperationException) { /* already finished */ } });

        var errors = process.StandardError.ReadToEndAsync(CancellationToken.None);
        var output = new StringBuilder();
        while (await process.StandardOutput.ReadLineAsync(CancellationToken.None) is { } line)
        {
            if (onLine is null) output.AppendLine(line); else onLine(line);
        }
        await process.WaitForExitAsync(CancellationToken.None);
        cancellation.ThrowIfCancellationRequested();
        if (process.ExitCode != 0) throw new InvalidQuizException($"{tool} failed: {await errors}");
        return output.ToString();
    }
}
