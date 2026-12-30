using System.Text;
using System.Text.Json;
using SnippetQuiz.Library;

public sealed class SessionTests
{
    private readonly string _folder = Path.Combine(AppContext.BaseDirectory, "work", Guid.NewGuid().ToString("N"));
    private readonly QuizLibrary _library;
    private readonly List<string> _recycled = [];

    public SessionTests()
    {
        Directory.CreateDirectory(_folder);
        _library = new QuizLibrary(Path.Combine(_folder, "library"), path =>
        {
            _recycled.Add(path);
            File.Move(path, Path.Combine(_folder, Path.GetFileName(path)));
        });
    }

    private static Session Sample(int completed = 1, int score = -3) => new(
        "Gry, Filmy", "ABCDE", "secret-of-the-room", completed, new SessionSettings(3, 5, true),
        [new SessionPlayer("P1", "KEY111", "Żółw", "🦊", score), new SessionPlayer("P2", "KEY222", "Jan", "🐸", 7)],
        [new SessionQuestion("Gry", "q1", 3, 1, null), new SessionQuestion("Filmy", "q1", 0, 2, [4, 2, 0])], true);

    [Fact]
    public void SavesReplacesAndReads()
    {
        _library.Sessions.Save("s1", Sample(0));
        _library.Sessions.Save("s1", Sample());
        var stored = _library.Sessions.Open("s1");
        Assert.Equal(JsonSerializer.Serialize(Sample()), JsonSerializer.Serialize(stored));
        var summary = Assert.Single(_library.Sessions.List());
        Assert.Equal(("Gry, Filmy", 1, 2, true), (summary.Name, summary.Completed, summary.Total, summary.Readable));
        Assert.Equal(new SessionScore("Żółw", "🦊", -3), summary.Players[0]);
        Assert.InRange(DateTime.UtcNow - summary.SavedAt, TimeSpan.FromSeconds(-5), TimeSpan.FromMinutes(1));
    }

    [Fact]
    public void ReadsSessionsFromBeforeTournaments()
    {
        _library.Sessions.Save("s1", Sample());
        using (var db = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={Path.Combine(_folder, "library", ".sessions", "s1.sqlite")};Pooling=False"))
        {
            db.Open();
            using var command = db.CreateCommand();
            command.CommandText = "ALTER TABLE info DROP COLUMN tournament; PRAGMA user_version = 1;";
            command.ExecuteNonQuery();
        }
        var old = _library.Sessions.Open("s1");
        Assert.Equal(JsonSerializer.Serialize(Sample() with { Tournament = false }), JsonSerializer.Serialize(old));
        _library.Sessions.Save("s1", old with { Tournament = true });
        Assert.True(_library.Sessions.Open("s1").Tournament);
    }

    [Fact]
    public void SessionsAreSeparateFromSets()
    {
        _library.Sessions.Save("s1", Sample());
        Assert.Empty(_library.List());
        Assert.Throws<QuizNotFoundException>(() => _library.Open(".sessions"));
    }

    [Fact]
    public void RemovedSessionIsRecycled()
    {
        _library.Sessions.Save("s1", Sample());
        _library.Sessions.Recycle("s1");
        Assert.Empty(_library.Sessions.List());
        Assert.EndsWith("s1.sqlite", Assert.Single(_recycled));
    }

    [Fact]
    public void DamagedSessionIsListedButCannotBeOpened()
    {
        _library.Sessions.Save("good", Sample());
        File.WriteAllText(Path.Combine(_folder, "library", ".sessions", "bad.sqlite"), new string('x', 5000));
        Assert.Equal([true, false], _library.Sessions.List().OrderBy(s => s.Id == "bad").Select(s => s.Readable));
        Assert.Throws<InvalidQuizException>(() => _library.Sessions.Open("bad"));
    }

    [Fact]
    public void RejectsInvalidContentAndNames()
    {
        var good = Sample();
        Session[] invalid =
        [
            good with { Completed = 3 }, good with { Completed = -1 }, good with { Questions = [] }, good with { Name = "" },
            good with { Settings = new SessionSettings(0, 5, false) },
            good with { Players = [good.Players[0], good.Players[0]] },
            good with { Players = [good.Players[0] with { Nick = "" }] },
            good with { Questions = [good.Questions[0] with { Penalty = -1 }, good.Questions[1]] },
            good with { Questions = [good.Questions[0] with { OrderPoints = [] }, good.Questions[1]] },
        ];
        foreach (var session in invalid) Assert.Throws<InvalidQuizException>(() => _library.Sessions.Save("s1", session));
        foreach (var id in new[] { "..", "", "a/b", "../quiz", "a.b" })
        {
            Assert.Throws<QuizNotFoundException>(() => _library.Sessions.Save(id, good));
            Assert.Throws<QuizNotFoundException>(() => _library.Sessions.Open(id));
        }
        Assert.Empty(_library.Sessions.List());
    }
}
