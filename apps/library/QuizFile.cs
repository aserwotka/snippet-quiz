using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using static SnippetQuiz.Library.Database;

namespace SnippetQuiz.Library;

/// <summary>Reads and writes the database of one question set.</summary>
internal static partial class QuizFile
{
    public const string FileName = "quiz.sqlite";
    private const int FormatVersion = 6;
    // Version 2 had only photos, version 3 had no multiple choice,
    // version 4 had no penalties in multiple choice,
    // version 5 had no levels. They are upgraded with the next save.
    private const int OldestVersion = 2;
    private const int MaxQuestions = 1000;

    [GeneratedRegex(@"\A[A-Za-z0-9]{1,64}\.(webp|png|jpg|mp4|m4a)\z")]
    private static partial Regex MediaName();

    [GeneratedRegex(@"\A[A-Za-z0-9-]{1,64}\z")]
    private static partial Regex QuestionId();

    public static bool IsMediaName(string name) => MediaName().IsMatch(name);

    public static void Validate(QuizSet set)
    {
        Require(!string.IsNullOrWhiteSpace(set.Name) && set.Name.Length <= 80, "Invalid set name");
        Require(set.Level is >= 1 and <= 3, "Invalid level");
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
            Require(q.Level is null or (>= 1 and <= 3), "Invalid level");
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

    /// <summary>Replaces the whole content in one transaction: a failure leaves the previous version.</summary>
    public static void Write(string path, QuizSet set)
    {
        Validate(set);
        using var db = Open(path, SqliteOpenMode.ReadWriteCreate);
        CheckVersion(db, OldestVersion, FormatVersion, allowEmpty: true);
        using var transaction = db.BeginTransaction();
        Execute(db, $"""
            DROP TABLE IF EXISTS info;
            DROP TABLE IF EXISTS question;
            CREATE TABLE info (name TEXT NOT NULL, level INTEGER NOT NULL);
            CREATE TABLE question (
                position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, name TEXT NOT NULL,
                text TEXT NOT NULL, answer TEXT NOT NULL, points INTEGER NOT NULL, penalty INTEGER NOT NULL,
                photo TEXT, crop_x REAL NOT NULL, crop_y REAL NOT NULL, crop_width REAL NOT NULL, crop_height REAL NOT NULL,
                question_file TEXT, question_start REAL, question_end REAL,
                answer_file TEXT, answer_start REAL, answer_end REAL, source TEXT,
                time_limit INTEGER, order_points TEXT, wrong TEXT, level INTEGER);
            PRAGMA user_version = {FormatVersion};
            """);
        Execute(db, "INSERT INTO info VALUES ($name,$level)", ("$name", set.Name.Trim()), ("$level", set.Level));
        for (var i = 0; i < set.Questions.Count; i++)
        {
            var q = set.Questions[i];
            Execute(db, "INSERT INTO question VALUES ($position,$id,$type,$name,$text,$answer,$points,$penalty,$photo,$x,$y,$w,$h,$qf,$qs,$qe,$af,$as,$ae,$source,$limit,$order,$wrong,$level)",
                ("$position", i), ("$id", q.Id), ("$type", q.Type), ("$name", q.Name), ("$text", q.Text), ("$answer", q.Answer),
                ("$points", q.Points), ("$penalty", q.Penalty), ("$photo", q.Photo),
                ("$x", q.Crop.X), ("$y", q.Crop.Y), ("$w", q.Crop.Width), ("$h", q.Crop.Height),
                ("$qf", q.Clip?.Question.File), ("$qs", q.Clip?.Question.Start), ("$qe", q.Clip?.Question.End),
                ("$af", q.Clip?.Answer.File), ("$as", q.Clip?.Answer.Start), ("$ae", q.Clip?.Answer.End), ("$source", q.Clip?.Source),
                ("$limit", q.Choice?.TimeLimit), ("$order", q.Choice is null ? null : JsonSerializer.Serialize(q.Choice.Points)),
                ("$wrong", q.Choice is null ? null : JsonSerializer.Serialize(q.Choice.Wrong)), ("$level", q.Level));
        }
        transaction.Commit();
    }

    public static QuizSet Read(string path)
    {
        if (!File.Exists(path)) throw new InvalidQuizException("The question set has no database");
        try
        {
            using var db = Open(path, SqliteOpenMode.ReadOnly);
            var version = CheckVersion(db, OldestVersion, FormatVersion, allowEmpty: false);
            using var info = db.CreateCommand();
            info.CommandText = $"SELECT name, {(version < 6 ? "1" : "level")} FROM info";
            string name;
            int level;
            using (var row = info.ExecuteReader())
            {
                if (!row.Read()) throw new InvalidQuizException("The question set has no name");
                (name, level) = (row.GetString(0), row.GetInt32(1));
            }
            using var command = db.CreateCommand();
            command.CommandText = $"""
                SELECT id, type, name, text, answer, points,
                    {(version == 4 ? "CASE WHEN wrong IS NULL THEN penalty ELSE 0 END" : "penalty")}, photo, crop_x, crop_y, crop_width, crop_height,
                    {(version < 3 ? "NULL, NULL, NULL, NULL, NULL, NULL, NULL" : "question_file, question_start, question_end, answer_file, answer_start, answer_end, source")},
                    {(version < 4 ? "NULL, NULL, NULL" : "time_limit, order_points, wrong")},
                    {(version < 6 ? "NULL" : "level")}
                FROM question ORDER BY position LIMIT {MaxQuestions + 1}
                """;
            using var rows = command.ExecuteReader();
            var questions = new List<Question>();
            while (rows.Read())
                questions.Add(new Question(rows.GetString(0), rows.GetString(1), rows.GetString(2), rows.GetString(3), rows.GetString(4), rows.GetInt32(5), rows.GetInt32(6),
                    rows.IsDBNull(7) ? null : rows.GetString(7), new Crop(rows.GetDouble(8), rows.GetDouble(9), rows.GetDouble(10), rows.GetDouble(11)),
                    rows.IsDBNull(12) ? null : new Clip(
                        new Fragment(rows.GetString(12), rows.GetDouble(13), rows.GetDouble(14)),
                        new Fragment(rows.GetString(15), rows.GetDouble(16), rows.GetDouble(17)),
                        rows.IsDBNull(18) ? null : rows.GetString(18)),
                    rows.IsDBNull(19) ? null : new Choice(
                        JsonSerializer.Deserialize<string[]>(rows.GetString(21))!, rows.GetInt32(19), JsonSerializer.Deserialize<int[]>(rows.GetString(20))!),
                    rows.IsDBNull(22) ? null : rows.GetInt32(22)));
            var set = new QuizSet(name, questions, level);
            Validate(set);
            return set;
        }
        catch (Exception e) when (e is SqliteException or JsonException or InvalidOperationException or InvalidCastException or OverflowException)
        {
            throw new InvalidQuizException("The database of the question set is damaged", e);
        }
    }
}
