using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace SnippetQuiz.Library;

/// <summary>Reads and writes the database of one question set.</summary>
internal static partial class QuizFile
{
    public const string FileName = "quiz.sqlite";
    private const int FormatVersion = 4;
    // Version 2 had only photos, version 3 had no multiple choice. They are upgraded with the next save.
    private const int OldestVersion = 2;
    private const int MaxQuestions = 1000;

    [GeneratedRegex(@"\A[A-Za-z0-9]{1,64}\.(webp|png|jpg|mp4|m4a)\z")]
    private static partial Regex MediaName();

    [GeneratedRegex(@"\A[A-Za-z0-9-]{1,64}\z")]
    private static partial Regex QuestionId();

    public static bool IsMediaName(string name) => MediaName().IsMatch(name);

    public static void Validate(QuizSet set)
    {
        static void Require(bool condition, string message)
        {
            if (!condition) throw new InvalidQuizException(message);
        }

        Require(!string.IsNullOrWhiteSpace(set.Name) && set.Name.Length <= 80, "Invalid set name");
        Require(set.Questions is not null && set.Questions.Count <= MaxQuestions, "Too many questions");
        Require(set.Questions!.Select(q => q?.Id).Distinct().Count() == set.Questions!.Count, "Duplicate question ids");
        foreach (var q in set.Questions)
        {
            Require(q?.Id is not null && QuestionId().IsMatch(q.Id), "Invalid question id");
            Require(q!.Type is Question.PhotoType or Question.VideoType or Question.AudioType, "Unknown question type");
            Require(q.Type == Question.PhotoType ? q.Clip is null : q.Photo is null && q.Clip is not null, "Media do not match the question type");
            if (q.Clip is { } clip)
            {
                var extension = q.Type == Question.VideoType ? ".mp4" : ".m4a";
                foreach (var f in new[] { clip.Question, clip.Answer })
                    Require(f?.File is not null && IsMediaName(f.File) && f.File.EndsWith(extension, StringComparison.Ordinal) && f.Start >= 0 && f.End > f.Start, "Invalid fragment");
                Require(clip.Source is null or { Length: <= 1000 }, "Path too long");
            }
            Require(q.Name is { Length: <= 100 }, "Question name too long");
            if (q.Choice is { } choice)
            {
                Require(choice.Wrong is { Count: >= 1 and <= 5 } && choice.Wrong.All(o => o is { Length: <= 200 }) && q.Answer is { Length: <= 200 }, "Invalid options");
                Require(choice.TimeLimit is 0 or (>= 5 and <= 600), "Invalid time limit");
                Require(choice.Points is { Count: >= 1 and <= 8 } && choice.Points.All(p => p is >= 0 and <= 1000), "Invalid points");
            }
            Require(q.Text is { Length: <= 500 } && q.Answer is { Length: <= 500 }, "Text too long");
            Require(q.Points is >= 0 and <= 1000 && q.Penalty is >= 0 and <= 1000, "Points out of range");
            Require(q.Photo is null || IsMediaName(q.Photo) && Path.GetExtension(q.Photo) is ".webp" or ".png" or ".jpg", "Invalid photo name");
            Require(q.Crop is { X: >= 0, Y: >= 0, Width: > 0, Height: > 0 } c && c.X + c.Width <= 1.0001 && c.Y + c.Height <= 1.0001, "Invalid crop");
        }
    }

    // Without pooling the file is released at once, so the folder can be moved or archived.
    private static SqliteConnection Open(string path, SqliteOpenMode mode)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = mode, Pooling = false }.ToString());
        connection.Open();
        return connection;
    }

    /// <summary>Replaces the whole content in one transaction: a failure leaves the previous version.</summary>
    public static void Write(string path, QuizSet set)
    {
        Validate(set);
        using var db = Open(path, SqliteOpenMode.ReadWriteCreate);
        CheckVersion(db, allowEmpty: true);
        using var transaction = db.BeginTransaction();
        Execute(db, $"""
            DROP TABLE IF EXISTS info;
            DROP TABLE IF EXISTS question;
            CREATE TABLE info (name TEXT NOT NULL);
            CREATE TABLE question (
                position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, name TEXT NOT NULL,
                text TEXT NOT NULL, answer TEXT NOT NULL, points INTEGER NOT NULL, penalty INTEGER NOT NULL,
                photo TEXT, crop_x REAL NOT NULL, crop_y REAL NOT NULL, crop_width REAL NOT NULL, crop_height REAL NOT NULL,
                question_file TEXT, question_start REAL, question_end REAL,
                answer_file TEXT, answer_start REAL, answer_end REAL, source TEXT,
                time_limit INTEGER, order_points TEXT, wrong TEXT);
            PRAGMA user_version = {FormatVersion};
            """);
        Execute(db, "INSERT INTO info VALUES ($name)", ("$name", set.Name.Trim()));
        for (var i = 0; i < set.Questions.Count; i++)
        {
            var q = set.Questions[i];
            Execute(db, "INSERT INTO question VALUES ($position,$id,$type,$name,$text,$answer,$points,$penalty,$photo,$x,$y,$w,$h,$qf,$qs,$qe,$af,$as,$ae,$source,$limit,$order,$wrong)",
                ("$position", i), ("$id", q.Id), ("$type", q.Type), ("$name", q.Name), ("$text", q.Text), ("$answer", q.Answer),
                ("$points", q.Points), ("$penalty", q.Penalty), ("$photo", q.Photo),
                ("$x", q.Crop.X), ("$y", q.Crop.Y), ("$w", q.Crop.Width), ("$h", q.Crop.Height),
                ("$qf", q.Clip?.Question.File), ("$qs", q.Clip?.Question.Start), ("$qe", q.Clip?.Question.End),
                ("$af", q.Clip?.Answer.File), ("$as", q.Clip?.Answer.Start), ("$ae", q.Clip?.Answer.End), ("$source", q.Clip?.Source),
                ("$limit", q.Choice?.TimeLimit), ("$order", q.Choice is null ? null : JsonSerializer.Serialize(q.Choice.Points)),
                ("$wrong", q.Choice is null ? null : JsonSerializer.Serialize(q.Choice.Wrong)));
        }
        transaction.Commit();
    }

    public static QuizSet Read(string path)
    {
        if (!File.Exists(path)) throw new InvalidQuizException("The question set has no database");
        try
        {
            using var db = Open(path, SqliteOpenMode.ReadOnly);
            var version = CheckVersion(db, allowEmpty: false);
            using var info = db.CreateCommand();
            info.CommandText = "SELECT name FROM info";
            var name = info.ExecuteScalar() as string ?? "";
            using var command = db.CreateCommand();
            command.CommandText = $"""
                SELECT id, type, name, text, answer, points, penalty, photo, crop_x, crop_y, crop_width, crop_height,
                    {(version < 3 ? "NULL, NULL, NULL, NULL, NULL, NULL, NULL" : "question_file, question_start, question_end, answer_file, answer_start, answer_end, source")},
                    {(version < 4 ? "NULL, NULL, NULL" : "time_limit, order_points, wrong")}
                FROM question ORDER BY position LIMIT {MaxQuestions + 1}
                """;
            using var row = command.ExecuteReader();
            var questions = new List<Question>();
            while (row.Read())
                questions.Add(new Question(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetInt32(6),
                    row.IsDBNull(7) ? null : row.GetString(7), new Crop(row.GetDouble(8), row.GetDouble(9), row.GetDouble(10), row.GetDouble(11)),
                    row.IsDBNull(12) ? null : new Clip(
                        new Fragment(row.GetString(12), row.GetDouble(13), row.GetDouble(14)),
                        new Fragment(row.GetString(15), row.GetDouble(16), row.GetDouble(17)),
                        row.IsDBNull(18) ? null : row.GetString(18)),
                    row.IsDBNull(19) ? null : new Choice(
                        JsonSerializer.Deserialize<string[]>(row.GetString(21))!, row.GetInt32(19), JsonSerializer.Deserialize<int[]>(row.GetString(20))!)));
            var set = new QuizSet(name, questions);
            Validate(set);
            return set;
        }
        catch (Exception e) when (e is SqliteException or JsonException or InvalidOperationException or InvalidCastException or OverflowException)
        {
            throw new InvalidQuizException("The database of the question set is damaged", e);
        }
    }

    private static long CheckVersion(SqliteConnection db, bool allowEmpty)
    {
        using var command = db.CreateCommand();
        command.CommandText = "PRAGMA user_version";
        var version = (long)command.ExecuteScalar()!;
        if (version is not (>= OldestVersion and <= FormatVersion) && !(allowEmpty && version == 0))
            throw new InvalidQuizException($"Unsupported format version {version}");
        return version;
    }

    private static void Execute(SqliteConnection db, string sql, params (string Name, object? Value)[] parameters)
    {
        using var command = db.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        command.ExecuteNonQuery();
    }
}
