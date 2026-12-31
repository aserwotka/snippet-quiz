using System.IO.Compression;
using System.Text;
using System.Text.Json;
using SnippetQuiz.Library;

/// <summary>Every test works in its own new folder inside the build output (ignored by git); nothing is erased.</summary>
public sealed class LibraryTests : IFileDialogs
{
    private readonly string _folder = Path.Combine(AppContext.BaseDirectory, "work", Guid.NewGuid().ToString("N"));
    private readonly QuizLibrary _library;
    private string? _chosenFile;
    private string Root => Path.Combine(_folder, "library");
    private string Bin => Path.Combine(_folder, "bin");

    public LibraryTests()
    {
        Directory.CreateDirectory(Bin);
        _library = new QuizLibrary(Root, path => Directory.Move(path, Path.Combine(Bin, Path.GetFileName(path))));
    }

    Task<string?> IFileDialogs.ChooseExportPathAsync(string suggestedName) => Task.FromResult(_chosenFile);
    Task<string?> IFileDialogs.ChooseImportFileAsync() => Task.FromResult(_chosenFile);
    Task<string?> IFileDialogs.ChooseMediaFileAsync() => Task.FromResult(_chosenFile);

    private static Stream Bytes(string text) => new MemoryStream(Encoding.UTF8.GetBytes(text));
    private static Question Photo(string id, string? photo) =>
        new(id, Question.PhotoType, "Pytanie o grę", "Co to?", "Zażółć", 3, 1, photo, new Crop(0.1, 0.2, 0.3, 0.4), null, null);

    private (string Id, string Photo) CreateSample(string name = "Filmy i gry")
    {
        var id = _library.Create(name).Id;
        var photo = _library.AddMedia(id, "webp", Bytes("picture"));
        _library.Save(id, new QuizSet(name, [Photo("b", photo), Photo("a", null)]));
        return (id, photo);
    }

    [Fact]
    public void CountsCompleteQuestionsOnEachLevel()
    {
        var (id, photo) = CreateSample();
        _library.Save(id, new QuizSet("Filmy i gry", [Photo("a", photo), Photo("b", photo) with { Level = 3 }, Photo("c", photo), Photo("d", null)], 2));
        Assert.Equal([0, 2, 1], Assert.Single(_library.List()).ReadyByLevel);
    }

    [Fact]
    public void SavesAndReadsASetInOrder()
    {
        var (id, photo) = CreateSample();
        Assert.Equal([Photo("b", photo), Photo("a", null)], _library.Open(id).Questions);
        var summary = Assert.Single(_library.List());
        Assert.Equal(("Filmy-i-gry", "Filmy i gry", 2, 1, true), (summary.Id, summary.Name, summary.QuestionCount, summary.ReadyCount, summary.Readable));
        using var reader = new StreamReader(_library.OpenMedia(id, photo));
        Assert.Equal("picture", reader.ReadToEnd());
    }

    [Theory]
    [InlineData("Łąka: test / 1?", "Łąka-test-1")]
    [InlineData("..\\..\\evil", "evil")]
    [InlineData("CON", "quiz-CON")]
    [InlineData("???", "quiz")]
    public void FolderNamesAreSafeAndHaveNoSpaces(string name, string folder) => Assert.Equal(folder, _library.Create(name).Id);

    [Fact]
    public void RepeatedNamesGetANumber()
    {
        _library.Create("Quiz");
        var second = _library.Create("quiz");
        Assert.Equal(("quiz (2)", "quiz-2"), (second.Name, second.Id));
    }

    [Fact]
    public void RemovedSetIsRecycledAsAWhole()
    {
        var (id, photo) = CreateSample();
        _library.Recycle(id);
        Assert.Empty(_library.List());
        Assert.True(File.Exists(Path.Combine(Bin, id, "media", photo)));
    }

    [Fact]
    public void ExportAndImportCreateAnIndependentCopy()
    {
        var (id, photo) = CreateSample();
        var replaced = _library.AddMedia(id, "png", Bytes("old photo"));
        var zip = Path.Combine(_folder, "set.zip");
        File.WriteAllText(zip, "previous export");
        _library.Export(id, zip);
        using (var archive = ZipFile.OpenRead(zip)) Assert.DoesNotContain(archive.Entries, e => e.Name == replaced);
        var copy = _library.Import(zip);
        Assert.Equal(("Filmy i gry (2)", "Filmy-i-gry-2", 2, 1), (copy.Name, copy.Id, copy.QuestionCount, copy.ReadyCount));
        _library.Recycle(id);
        Assert.Equal(photo, _library.Open(copy.Id).Questions[0].Photo);
        _library.OpenMedia(copy.Id, photo).Dispose();
    }

    [Fact]
    public void ImportRejectsForeignAndIncompleteFilesWithoutATrace()
    {
        var (id, photo) = CreateSample();
        string NewPath() => Path.Combine(_folder, $"{Guid.NewGuid():N}.zip");
        void Rejected(string zip)
        {
            Assert.Throws<InvalidQuizException>(() => _library.Import(zip));
            Assert.Single(Directory.GetDirectories(Root));
        }

        var text = NewPath();
        File.WriteAllText(text, "not a zip");
        Rejected(text);
        var foreign = NewPath();
        using (var archive = ZipFile.Open(foreign, ZipArchiveMode.Create))
            using (var writer = new StreamWriter(archive.CreateEntry("quiz.sqlite").Open())) writer.Write(new string('x', 5000));
        Rejected(foreign);
        var incomplete = NewPath();
        using (var archive = ZipFile.Open(incomplete, ZipArchiveMode.Create))
            archive.CreateEntryFromFile(Path.Combine(Root, id, "quiz.sqlite"), "quiz.sqlite");
        Rejected(incomplete);
    }

    [Fact]
    public void ImportIgnoresEntriesThatPointOutside()
    {
        var (id, _) = CreateSample();
        var zip = Path.Combine(_folder, "set.zip");
        _library.Export(id, zip);
        using (var archive = ZipFile.Open(zip, ZipArchiveMode.Update)) archive.CreateEntry("../../evil.txt");
        _library.Import(zip);
        Assert.Empty(Directory.GetFiles(_folder, "evil.txt", SearchOption.AllDirectories));
    }

    [Fact]
    public void MultipleChoiceQuestionsAreStoredAndChecked()
    {
        var id = _library.Create("Quiz").Id;
        var question = Photo("q", null) with { Answer = "Zażółć", Choice = new Choice(["B", "\"C\", D"], 20, [4, 2, 1, 0]) };
        _library.Save(id, new QuizSet("Quiz", [question]));
        var stored = _library.Open(id).Questions[0];
        Assert.Equal(question.Choice.Wrong, stored.Choice!.Wrong);
        Assert.Equal(question.Choice.Points, stored.Choice.Points);
        Assert.Equal(20, stored.Choice.TimeLimit);
        Assert.True(stored.IsReady(), "a question with text only is complete");

        Question With(string[] wrong, int limit = 20, int[]? points = null) => question with { Choice = new Choice(wrong, limit, points ?? [1]) };
        Assert.False(With(["B", " "]).IsReady());
        Assert.False(With(["B", "b "]).IsReady());
        Assert.False(With(["zażółć"]).IsReady());
        foreach (var bad in new[] { With([]), With(["1", "2", "3", "4", "5", "6"]), With(["B"], 3), With(["B"], -1), With(["B"], 20, []), With(["B"], 20, [-1]), With([null!]) })
            Assert.Throws<InvalidQuizException>(() => _library.Save(id, new QuizSet("Quiz", [bad])));
    }

    [Fact]
    public void LevelsAreStoredCheckedAndExported()
    {
        var id = _library.Create("Quiz").Id;
        Assert.Equal(1, _library.Open(id).Level);
        _library.Save(id, new QuizSet("Quiz", [Photo("a", null), Photo("b", null) with { Level = 3 }], 2));
        var zip = Path.Combine(_folder, "levels.zip");
        _library.Export(id, zip);
        var set = _library.Open(_library.Import(zip).Id);
        Assert.Equal(2, set.Level);
        Assert.Equal([null, 3], set.Questions.Select(q => q.Level));
        Assert.Throws<InvalidQuizException>(() => _library.Save(id, set with { Level = 4 }));
        Assert.Throws<InvalidQuizException>(() => _library.Save(id, set with { Questions = [Photo("a", null) with { Level = 0 }] }));
    }

    [Fact]
    public void HiddenPenaltiesOfVersion4AreTurnedOff()
    {
        var id = _library.Create("Quiz").Id;
        var choice = Photo("c", null) with { Penalty = 2, Choice = new Choice(["B"], 20, [1]) };
        _library.Save(id, new QuizSet("Quiz", [choice, Photo("v", null) with { Penalty = 2 }]));
        Assert.Equal([2, 2], _library.Open(id).Questions.Select(q => q.Penalty));
        using (var db = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={Path.Combine(Root, id, "quiz.sqlite")};Pooling=False"))
        {
            db.Open();
            using var command = db.CreateCommand();
            command.CommandText = "PRAGMA user_version = 4";
            command.ExecuteNonQuery();
        }
        // In version 4 the penalty of a multiple choice question was stored, but neither shown nor used.
        Assert.Equal([0, 2], _library.Open(id).Questions.Select(q => q.Penalty));
    }

    [Fact]
    public void DamagedSetIsListedButDoesNotBreakTheOthers()
    {
        CreateSample();
        var broken = _library.Create("Zepsuty").Id;
        File.WriteAllText(Path.Combine(Root, broken, "quiz.sqlite"), new string('x', 5000));
        Assert.Equal([true, false], _library.List().Select(s => s.Readable));
    }

    [Theory]
    [InlineData("..")]
    [InlineData(".")]
    [InlineData("")]
    [InlineData("missing")]
    [InlineData("a/../..")]
    [InlineData("C:\\")]
    public void RejectsPathsOutsideTheLibrary(string id)
    {
        CreateSample();
        Assert.Throws<QuizNotFoundException>(() => _library.Open(id));
        Assert.Throws<QuizNotFoundException>(() => _library.OpenMedia(id, "a.webp"));
    }

    [Fact]
    public async Task ApiCoversTheWholeEditingCycle()
    {
        using var sources = new MediaSources(Path.Combine(_folder, "temp"));
        var api = new LibraryApi(_library, sources, this);
        async Task<(int Status, JsonElement Body)> Call(string method, string path, string body = "", string? type = null)
        {
            var response = await api.HandleAsync(method, path, type, Bytes(body));
            using var content = response.Content;
            return (response.Status, content is null ? default : JsonDocument.Parse(content).RootElement);
        }

        var id = (await Call("POST", "/api/sets", """{"name":"Mój quiz"}""")).Body.GetProperty("id").GetString();
        var url = $"/api/sets/{Uri.EscapeDataString(id!)}";
        var photo = (await Call("POST", $"{url}/media", "data", "image/webp")).Body.GetProperty("name").GetString();
        const string crop = """{"x":0,"y":0,"width":1,"height":1}""";
        string Set(string photoJson, string name = "Nowa") =>
            $$"""{"name":"{{name}}","questions":[{"id":"q1","type":"photo","name":"N","text":"T","answer":"A","points":2,"penalty":0,"photo":{{photoJson}},"crop":{{crop}},"clip":null,"choice":null}]}""";
        Assert.Equal(204, (await Call("PUT", url, Set($"\"{photo}\""))).Status);
        var media = await api.HandleAsync("GET", $"{url}/media/{photo}", null, Stream.Null);
        Assert.Equal("image/webp", media.ContentType);
        media.Content!.Dispose();

        foreach (var bad in new[] { "", "{}", "null", "{", """{"name":"x"}""", Set("\"../../x.webp\""), Set("null", ""), """{"name":"x","questions":[null]}""" })
            Assert.Equal(400, (await Call("PUT", url, bad)).Status);
        Assert.Equal("Nowa", (await Call("GET", url)).Body.GetProperty("name").GetString());
        Assert.Equal(400, (await Call("POST", $"{url}/media", "x", "image/svg+xml")).Status);
        Assert.Equal(404, (await Call("GET", "/api/sets/..%2F..")).Status);
        Assert.Equal(404, (await Call("GET", $"{url}/media/..%2Fquiz.sqlite")).Status);

        Assert.False((await Call("POST", $"{url}/export")).Body.GetProperty("done").GetBoolean());
        _chosenFile = Path.Combine(_folder, "e.zip");
        Assert.True((await Call("POST", $"{url}/export")).Body.GetProperty("done").GetBoolean());
        Assert.Equal("Nowa (2)", (await Call("POST", "/api/import")).Body.GetProperty("set").GetProperty("name").GetString());
        Assert.Equal(2, (await Call("GET", "/api/sets")).Body.GetArrayLength());

        const string session = """{"name":"S","code":"ABCDE","secret":"x","completed":0,"settings":{"countdownSeconds":3,"lockoutSeconds":5,"countdownAfterWrong":false},"players":[],"questions":[{"set":"a","id":"q","points":1,"penalty":0,"orderPoints":null}],"tournament":false}""";
        Assert.Equal(204, (await Call("PUT", "/api/sessions/S1", session)).Status);
        Assert.Equal(session, (await Call("GET", "/api/sessions/S1")).Body.GetRawText());
        Assert.Equal(1, (await Call("GET", "/api/sessions")).Body.GetArrayLength());
        Assert.Equal(400, (await Call("PUT", "/api/sessions/S1", """{"name":"S"}""")).Status);
        Assert.Equal(404, (await Call("GET", "/api/sessions/..%2FS1")).Status);
        Assert.Equal(204, (await Call("DELETE", "/api/sessions/S1")).Status);
        Assert.Equal(404, (await Call("GET", "/api/sessions/S1")).Status);
    }
}
