using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using static SnippetQuiz.Library.Database;

namespace SnippetQuiz.Library;

/// <summary>Saved sessions: one database file each, separate from question sets.</summary>
/// <param name="recycle">Moves a file to the recycle bin.</param>
public sealed partial class SessionStore(string folder, Action<string> recycle)
{
    private const int FormatVersion = 2;
    // Version 1 had no tournaments. It is upgraded with the next save.
    private const int OldestVersion = 1;
    private const string Extension = ".sqlite";
    private const int MaxQuestions = 10_000, MaxPlayers = 8, MaxScore = 1_000_000_000;

    private readonly Lock _lock = new();

    [GeneratedRegex(@"\A[A-Za-z0-9]{1,64}\z")]
    private static partial Regex SessionId();

    /// <summary>The most recent first.</summary>
    public IReadOnlyList<SessionSummary> List()
    {
        lock (_lock)
        {
            if (!Directory.Exists(folder)) return [];
            return [.. Directory.EnumerateFiles(folder, "*" + Extension)
                .Where(file => SessionId().IsMatch(System.IO.Path.GetFileNameWithoutExtension(file)))
                .Select(Summarize).OrderByDescending(s => s.SavedAt)];
        }
    }

    public Session Open(string id)
    {
        lock (_lock) return Read(ExistingPath(id));
    }

    /// <summary>Creates the session or replaces its content in one transaction: a failure leaves the previous version.</summary>
    public void Save(string id, Session session)
    {
        Validate(session);
        lock (_lock)
        {
            var path = Path(id);
            Directory.CreateDirectory(folder);
            using var db = Database.Open(path, SqliteOpenMode.ReadWriteCreate);
            CheckVersion(db, OldestVersion, FormatVersion, allowEmpty: true);
            using var transaction = db.BeginTransaction();
            Execute(db, $"""
                DROP TABLE IF EXISTS info;
                DROP TABLE IF EXISTS player;
                DROP TABLE IF EXISTS question;
                CREATE TABLE info (name TEXT NOT NULL, code TEXT NOT NULL, secret TEXT NOT NULL, completed INTEGER NOT NULL,
                    countdown INTEGER NOT NULL, lockout INTEGER NOT NULL, countdown_after_wrong INTEGER NOT NULL, tournament INTEGER NOT NULL);
                CREATE TABLE player (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, key TEXT NOT NULL UNIQUE,
                    nick TEXT NOT NULL, avatar TEXT NOT NULL, score INTEGER NOT NULL);
                CREATE TABLE question (position INTEGER PRIMARY KEY, question_set TEXT NOT NULL, id TEXT NOT NULL,
                    points INTEGER NOT NULL, penalty INTEGER NOT NULL, order_points TEXT);
                PRAGMA user_version = {FormatVersion};
                """);
            var settings = session.Settings;
            Execute(db, "INSERT INTO info VALUES ($name,$code,$secret,$completed,$countdown,$lockout,$after,$tournament)",
                ("$name", session.Name), ("$code", session.Code), ("$secret", session.Secret), ("$completed", session.Completed),
                ("$countdown", settings.CountdownSeconds), ("$lockout", settings.LockoutSeconds), ("$after", settings.CountdownAfterWrong), ("$tournament", session.Tournament));
            foreach (var (i, p) in session.Players.Index())
                Execute(db, "INSERT INTO player VALUES ($position,$id,$key,$nick,$avatar,$score)",
                    ("$position", i), ("$id", p.Id), ("$key", p.Key), ("$nick", p.Nick), ("$avatar", p.Avatar), ("$score", p.Score));
            foreach (var (i, q) in session.Questions.Index())
                Execute(db, "INSERT INTO question VALUES ($position,$set,$id,$points,$penalty,$order)",
                    ("$position", i), ("$set", q.Set), ("$id", q.Id), ("$points", q.Points), ("$penalty", q.Penalty),
                    ("$order", q.OrderPoints is null ? null : JsonSerializer.Serialize(q.OrderPoints)));
            transaction.Commit();
        }
    }

    public void Recycle(string id)
    {
        lock (_lock) recycle(ExistingPath(id));
    }

    private static Session Read(string path)
    {
        try
        {
            using var db = Database.Open(path, SqliteOpenMode.ReadOnly);
            var version = CheckVersion(db, OldestVersion, FormatVersion, allowEmpty: false);
            List<T> Rows<T>(string sql, Func<SqliteDataReader, T> map)
            {
                using var command = db.CreateCommand();
                command.CommandText = sql;
                using var row = command.ExecuteReader();
                var rows = new List<T>();
                while (row.Read()) rows.Add(map(row));
                return rows;
            }

            var players = Rows($"SELECT id, key, nick, avatar, score FROM player ORDER BY position LIMIT {MaxPlayers + 1}",
                r => new SessionPlayer(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetInt32(4)));
            var questions = Rows($"SELECT question_set, id, points, penalty, order_points FROM question ORDER BY position LIMIT {MaxQuestions + 1}",
                r => new SessionQuestion(r.GetString(0), r.GetString(1), r.GetInt32(2), r.GetInt32(3), r.IsDBNull(4) ? null : JsonSerializer.Deserialize<int[]>(r.GetString(4))));
            var session = Rows($"SELECT name, code, secret, completed, countdown, lockout, countdown_after_wrong, {(version < 2 ? "0" : "tournament")} FROM info",
                r => new Session(r.GetString(0), r.GetString(1), r.GetString(2), r.GetInt32(3), new SessionSettings(r.GetInt32(4), r.GetInt32(5), r.GetBoolean(6)), players, questions, r.GetBoolean(7))).Single();
            Validate(session);
            return session;
        }
        catch (Exception e) when (e is SqliteException or JsonException or InvalidOperationException or InvalidCastException or OverflowException)
        {
            throw new InvalidQuizException("The database of the session is damaged", e);
        }
    }

    private static void Validate(Session s)
    {
        Require(s.Name is { Length: >= 1 and <= 200 }, "Invalid session name");
        Require(s.Code is { Length: >= 1 and <= 20 } && s.Secret is { Length: >= 1 and <= 100 }, "Invalid code");
        Require(s.Settings is { CountdownSeconds: >= 1 and <= 10, LockoutSeconds: >= 0 and <= 60 }, "Invalid settings");
        Require(s.Questions is { Count: >= 1 and <= MaxQuestions } && s.Completed >= 0 && s.Completed <= s.Questions.Count, "Invalid questions");
        foreach (var q in s.Questions)
        {
            Require(q is { Set.Length: >= 1 and <= 200, Id.Length: >= 1 and <= 64, Points: >= 0 and <= 1000, Penalty: >= 0 and <= 1000 }, "Invalid question");
            Require(q.OrderPoints is null || q.OrderPoints.Count is >= 1 and <= 8 && q.OrderPoints.All(p => p is >= 0 and <= 1000), "Invalid points");
        }
        Require(s.Players is { Count: <= MaxPlayers }, "Too many players");
        foreach (var p in s.Players)
            Require(p is { Id.Length: >= 1 and <= 20, Key.Length: >= 1 and <= 20, Nick.Length: >= 1 and <= 100, Avatar.Length: >= 1 and <= 20, Score: >= -MaxScore and <= MaxScore }, "Invalid player");
        Require(s.Players.DistinctBy(p => p.Id).Count() == s.Players.Count && s.Players.DistinctBy(p => p.Key).Count() == s.Players.Count, "Duplicate players");
    }

    private static SessionSummary Summarize(string path)
    {
        var (id, savedAt) = (System.IO.Path.GetFileNameWithoutExtension(path), File.GetLastWriteTimeUtc(path));
        try
        {
            var s = Read(path);
            return new SessionSummary(id, s.Name, savedAt, s.Completed, s.Questions.Count, [.. s.Players.Select(p => new SessionScore(p.Nick, p.Avatar, p.Score))], true);
        }
        catch (InvalidQuizException)
        {
            return new SessionSummary(id, id, savedAt, 0, 0, [], false);
        }
    }

    private string Path(string id) =>
        SessionId().IsMatch(id) ? System.IO.Path.Combine(folder, id + Extension) : throw new QuizNotFoundException("No such session");

    private string ExistingPath(string id)
    {
        var path = Path(id);
        return File.Exists(path) ? path : throw new QuizNotFoundException("No such session");
    }
}
