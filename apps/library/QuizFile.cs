using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace SnippetQuiz.Library;

/// <summary>Reads and writes the database of one question set.</summary>
internal static partial class QuizFile
{
    public const string FileName = "quiz.sqlite";
    private const int FormatVersion = 2;
    private const int MaxQuestions = 1000;

    [GeneratedRegex(@"\A[A-Za-z0-9]{1,64}\.(webp|png|jpg)\z")]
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
            Require(q!.Type == Question.PhotoType, "Unknown question type");
            Require(q.Name is { Length: <= 100 }, "Question name too long");
            Require(q.Text is { Length: <= 500 } && q.Answer is { Length: <= 500 }, "Text too long");
            Require(q.Points is >= 0 and <= 1000 && q.Penalty is >= 0 and <= 1000, "Points out of range");
            Require(q.Photo is null || IsMediaName(q.Photo), "Invalid photo name");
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
            CREATE TABLE IF NOT EXISTS info (name TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS question (
                position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, name TEXT NOT NULL,
                text TEXT NOT NULL, answer TEXT NOT NULL, points INTEGER NOT NULL, penalty INTEGER NOT NULL,
                photo TEXT, crop_x REAL NOT NULL, crop_y REAL NOT NULL, crop_width REAL NOT NULL, crop_height REAL NOT NULL);
            DELETE FROM info;
            DELETE FROM question;
            PRAGMA user_version = {FormatVersion};
            """);
        Execute(db, "INSERT INTO info VALUES ($name)", ("$name", set.Name.Trim()));
        for (var i = 0; i < set.Questions.Count; i++)
        {
            var q = set.Questions[i];
            Execute(db, "INSERT INTO question VALUES ($position,$id,$type,$name,$text,$answer,$points,$penalty,$photo,$x,$y,$w,$h)",
                ("$position", i), ("$id", q.Id), ("$type", q.Type), ("$name", q.Name), ("$text", q.Text), ("$answer", q.Answer),
                ("$points", q.Points), ("$penalty", q.Penalty), ("$photo", (object?)q.Photo ?? DBNull.Value),
                ("$x", q.Crop.X), ("$y", q.Crop.Y), ("$w", q.Crop.Width), ("$h", q.Crop.Height));
        }
        transaction.Commit();
    }

    public static QuizSet Read(string path)
    {
        if (!File.Exists(path)) throw new InvalidQuizException("The question set has no database");
        try
        {
            using var db = Open(path, SqliteOpenMode.ReadOnly);
            CheckVersion(db, allowEmpty: false);
            using var info = db.CreateCommand();
            info.CommandText = "SELECT name FROM info";
            var name = info.ExecuteScalar() as string ?? "";
            using var command = db.CreateCommand();
            command.CommandText = $"""
                SELECT id, type, name, text, answer, points, penalty, photo, crop_x, crop_y, crop_width, crop_height
                FROM question ORDER BY position LIMIT {MaxQuestions + 1}
                """;
            using var row = command.ExecuteReader();
            var questions = new List<Question>();
            while (row.Read())
                questions.Add(new Question(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetInt32(6),
                    row.IsDBNull(7) ? null : row.GetString(7), new Crop(row.GetDouble(8), row.GetDouble(9), row.GetDouble(10), row.GetDouble(11))));
            var set = new QuizSet(name, questions);
            Validate(set);
            return set;
        }
        catch (Exception e) when (e is SqliteException or InvalidOperationException or InvalidCastException or OverflowException)
        {
            throw new InvalidQuizException("The database of the question set is damaged", e);
        }
    }

    private static void CheckVersion(SqliteConnection db, bool allowEmpty)
    {
        using var command = db.CreateCommand();
        command.CommandText = "PRAGMA user_version";
        var version = (long)command.ExecuteScalar()!;
        if (version != FormatVersion && !(allowEmpty && version == 0))
            throw new InvalidQuizException($"Unsupported format version {version}");
    }

    private static void Execute(SqliteConnection db, string sql, params (string Name, object Value)[] parameters)
    {
        using var command = db.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value);
        command.ExecuteNonQuery();
    }
}
