using Microsoft.Data.Sqlite;

namespace SnippetQuiz.Library;

/// <summary>What the files of question sets and sessions have in common.</summary>
internal static class Database
{
    // Without pooling the file is released at once, so it can be moved or archived.
    public static SqliteConnection Open(string path, SqliteOpenMode mode)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, Mode = mode, Pooling = false }.ToString());
        connection.Open();
        return connection;
    }

    /// <summary>Version 0 means an empty, new file.</summary>
    public static long CheckVersion(SqliteConnection db, int oldest, int newest, bool allowEmpty)
    {
        using var command = db.CreateCommand();
        command.CommandText = "PRAGMA user_version";
        var version = (long)command.ExecuteScalar()!;
        if ((version < oldest || version > newest) && !(allowEmpty && version == 0))
            throw new InvalidQuizException($"Unsupported format version {version}");
        return version;
    }

    public static void Execute(SqliteConnection db, string sql, params (string Name, object? Value)[] parameters)
    {
        using var command = db.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        command.ExecuteNonQuery();
    }

    public static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidQuizException(message);
    }
}
