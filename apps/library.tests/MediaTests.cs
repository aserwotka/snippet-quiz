using System.Diagnostics;
using System.Text;
using Microsoft.Data.Sqlite;
using SnippetQuiz.Library;

/// <summary>Uses the real FFmpeg and short generated films. As in <see cref="LibraryTests"/>, nothing but temporary files is erased.</summary>
public sealed class MediaTests : IDisposable
{
    private readonly string _folder = Path.Combine(AppContext.BaseDirectory, "work", Guid.NewGuid().ToString("N"));
    private readonly MediaSources _sources;
    private readonly QuizLibrary _library;
    private string Temp => Path.Combine(_folder, "temp");

    public MediaTests()
    {
        Directory.CreateDirectory(_folder);
        _sources = new MediaSources(Temp);
        _library = new QuizLibrary(Path.Combine(_folder, "library"), _ => { });
    }

    public void Dispose() => _sources.Dispose();

    private static string Run(string tool, string arguments)
    {
        using var process = Process.Start(new ProcessStartInfo(tool, $"-v error {arguments}") { RedirectStandardOutput = true, CreateNoWindow = true })!;
        var output = process.StandardOutput.ReadToEnd();
        process.WaitForExit();
        Assert.Equal(0, process.ExitCode);
        return output;
    }

    private string Make(string name, string arguments)
    {
        var path = Path.Combine(_folder, name);
        Run("ffmpeg", $"-nostdin {arguments} \"{path}\"");
        return path;
    }

    private string Film(string name, string codecs, string size = "1920x1080") => Make(name,
        $"-f lavfi -i testsrc2=s={size}:r=50:d=4 -f lavfi -i sine=d=4 -metadata title=Secret {codecs} -shortest");

    [Fact]
    public async Task CutsASmallFragmentWithoutMetadata()
    {
        // The name checks quoting and non-English letters.
        var path = Film("Zażółć 'film' & more.mp4", "-c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac");
        var source = await _sources.OpenAsync(path);
        Assert.Equal(("video", true), (source.Kind, source.Playable));
        Assert.InRange(source.Duration, 3.9, 4.2);

        var id = _library.Create("Film").Id;
        var name = await _sources.CutAsync(source.Id, 1.5, 3, (type, file) => _library.AddMedia(id, type, file));
        var info = Run("ffprobe", $"-show_entries format=duration:format_tags:stream=codec_name,height,pix_fmt,r_frame_rate -of default=nk=0 \"{Path.Combine(_folder, "library", id, "media", name)}\"");
        foreach (var expected in new[] { "codec_name=h264", "codec_name=aac", "height=720", "pix_fmt=yuv420p", "r_frame_rate=30/1", "duration=1.5" }) Assert.Contains(expected, info);
        Assert.DoesNotContain("Secret", info);
        Assert.Empty(Directory.GetFiles(Temp));

        foreach (var (start, end) in new[] { (-1.0, 2.0), (2, 2), (3, 2), (3, 9), (double.NaN, 2) })
            await Assert.ThrowsAsync<InvalidQuizException>(() => _sources.CutAsync(source.Id, start, end, (_, _) => ""));
    }

    [Fact]
    public async Task ConvertsAFilmThatBrowsersCannotPlay()
    {
        var source = await _sources.OpenAsync(Film("a.mkv", "-c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a ac3", "320x240"));
        Assert.False(source.Playable);
        await _sources.ConvertAsync(source.Id);
        Assert.Equal(1, _sources.Progress(source.Id), 0.1);
        var part = _sources.OpenMedia(source.Id).Slice("bytes=0-99");
        Assert.Equal((206, "video/mp4", 100L), (part.Status, part.ContentType, part.Content!.Length));
        _sources.Close(source.Id);
        Assert.Empty(Directory.GetFiles(Temp));
        Assert.Throws<QuizNotFoundException>(() => _sources.OpenMedia(source.Id));
    }

    [Fact]
    public async Task ClosingStopsAConversion()
    {
        var source = await _sources.OpenAsync(Make("long.mkv", "-f lavfi -i testsrc2=s=1280x720:r=30:d=40 -c:v mpeg4 -q:v 10"));
        var conversion = _sources.ConvertAsync(source.Id);
        await Task.Delay(300);
        _sources.Close(source.Id);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => conversion.WaitAsync(TimeSpan.FromSeconds(5)));
        Assert.Empty(Directory.GetFiles(Temp));
    }

    [Fact]
    public async Task MusicWithACoverIsASound()
    {
        var cover = Make("cover.png", "-f lavfi -i color=red:s=64x64 -frames:v 1");
        var song = Make("song.mp3", $"-f lavfi -i sine=d=3 -i \"{cover}\" -map 0 -map 1 -c:v copy -disposition:v attached_pic");
        var source = await _sources.OpenAsync(song);
        Assert.Equal(("audio", true), (source.Kind, source.Playable));
        Assert.EndsWith(".m4a", await _sources.CutAsync(source.Id, 0, 2, (type, _) => $"x.{type}"));
    }

    [Fact]
    public async Task RejectsFilesThatAreNotMedia()
    {
        var text = Path.Combine(_folder, "text.mp4");
        File.WriteAllText(text, "not a film");
        await Assert.ThrowsAsync<InvalidQuizException>(() => _sources.OpenAsync(text));
        await Assert.ThrowsAsync<QuizNotFoundException>(() => _sources.OpenAsync(Path.Combine(_folder, "missing.mp4")));
        var playlist = Path.Combine(_folder, "list.m3u8");
        File.WriteAllText(playlist, "#EXTM3U\n#EXTINF:5,\nhttp://127.0.0.1:9/a.ts\n#EXT-X-ENDLIST\n");
        await Assert.ThrowsAsync<InvalidQuizException>(() => _sources.OpenAsync(playlist));
    }

    [Fact]
    public void ClipsAreStoredAndPathsAreNotExported()
    {
        var id = _library.Create("Film").Id;
        string Add(string text) => _library.AddMedia(id, "mp4", new MemoryStream(Encoding.UTF8.GetBytes(text)));
        var clip = new Clip(new Fragment(Add("q"), 1, 2.5), new Fragment(Add("a"), 7, 9), @"C:\Users\Someone\film.mkv");
        var question = new Question("q1", Question.VideoType, "", "T", "A", 1, 0, null, new Crop(0, 0, 1, 1), clip, null);
        _library.Save(id, new QuizSet("Film", [question]));
        Assert.Equal(question, _library.Open(id).Questions[0]);
        Assert.Equal(1, _library.List()[0].ReadyCount);

        var zip = Path.Combine(_folder, "set.zip");
        _library.Export(id, zip);
        using (var archive = System.IO.Compression.ZipFile.OpenRead(zip))
        {
            Assert.Equal(3, archive.Entries.Count);
            using var database = new MemoryStream();
            using (var content = archive.GetEntry("quiz.sqlite")!.Open()) content.CopyTo(database);
            Assert.DoesNotContain("Someone", Encoding.UTF8.GetString(database.ToArray()));
        }
        Assert.Equal(question with { Clip = clip with { Source = null } }, _library.Open(_library.Import(zip).Id).Questions[0]);

        foreach (var bad in new[] { question with { Type = "audio" }, question with { Type = "photo" }, question with { Clip = null }, question with { Photo = "a.webp" }, question with { Clip = clip with { Answer = new Fragment("x.mp4", 3, 2) } } })
            Assert.Throws<InvalidQuizException>(() => _library.Save(id, new QuizSet("Film", [bad])));
    }

    [Theory]
    [InlineData(2, "", "")]
    [InlineData(4, ", question_file TEXT, question_start REAL, question_end REAL, answer_file TEXT, answer_start REAL, answer_end REAL, source TEXT, time_limit INTEGER, order_points TEXT, wrong TEXT",
        ",'q.mp4',1,2,'a.mp4',3,4,'C:\\f.mkv',NULL,NULL,NULL")]
    [InlineData(3, ", question_file TEXT, question_start REAL, question_end REAL, answer_file TEXT, answer_start REAL, answer_end REAL, source TEXT", ",'q.mp4',1,2,'a.mp4',3,4,'C:\\f.mkv'")]
    public void ReadsAndUpgradesOlderSets(int version, string columns, string values)
    {
        var folder = Path.Combine(_folder, "library", "Old");
        Directory.CreateDirectory(folder);
        var path = Path.Combine(folder, "quiz.sqlite");
        using (var db = new SqliteConnection($"Data Source={path};Pooling=False"))
        {
            db.Open();
            using var command = db.CreateCommand();
            var (type, photo) = version == 2 ? ("photo", "'abc.webp'") : ("video", "NULL");
            command.CommandText = $"""
                CREATE TABLE info (name TEXT NOT NULL);
                CREATE TABLE question (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, name TEXT NOT NULL,
                    text TEXT NOT NULL, answer TEXT NOT NULL, points INTEGER NOT NULL, penalty INTEGER NOT NULL,
                    photo TEXT, crop_x REAL NOT NULL, crop_y REAL NOT NULL, crop_width REAL NOT NULL, crop_height REAL NOT NULL{columns});
                INSERT INTO info VALUES ('Stary');
                INSERT INTO question VALUES (0,'q1','{type}','N','T','A',3,1,{photo},0.1,0.2,0.3,0.4{values});
                PRAGMA user_version = {version};
                """;
            command.ExecuteNonQuery();
        }
        var crop = new Crop(0.1, 0.2, 0.3, 0.4);
        var expected = version == 2 ? new Question("q1", "photo", "N", "T", "A", 3, 1, "abc.webp", crop, null, null)
            : new Question("q1", "video", "N", "T", "A", 3, 1, null, crop, new Clip(new Fragment("q.mp4", 1, 2), new Fragment("a.mp4", 3, 4), @"C:\f.mkv"), null);
        var set = _library.Open("Old");
        Assert.Equal(expected, Assert.Single(set.Questions));
        _library.Save("Old", set);
        Assert.Equal(expected, Assert.Single(_library.Open("Old").Questions));
    }

    [Theory]
    [InlineData("bytes=2-4", 206, "bytes 2-4/10", "234")]
    [InlineData("bytes=7-", 206, "bytes 7-9/10", "789")]
    [InlineData("bytes=0-99", 206, "bytes 0-9/10", "0123456789")]
    [InlineData("bytes=10-", 416, "bytes */10", null)]
    [InlineData("bytes=5-2", 416, "bytes */10", null)]
    [InlineData("nonsense", 416, "bytes */10", null)]
    public void AnswersRangeRequests(string range, int status, string contentRange, string? text)
    {
        var response = new ApiResponse(200, "video/mp4", new MemoryStream("0123456789"u8.ToArray())).Slice(range);
        Assert.Equal((status, contentRange), (response.Status, response.ContentRange));
        Assert.Equal(text, response.Content is null ? null : new StreamReader(response.Content).ReadToEnd());
    }
}
