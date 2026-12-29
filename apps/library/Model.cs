namespace SnippetQuiz.Library;

/// <summary>The part of the photo shown as the question, in fractions of its size.</summary>
public sealed record Crop(double X, double Y, double Width, double Height);

/// <summary>A question as edited. Drafts may be incomplete: see <see cref="IsReady"/>.</summary>
/// <param name="Name">Optional label for the Game Master; never shown to players.</param>
/// <param name="Photo">File name in the media folder of the set.</param>
public sealed record Question(
    string Id, string Type, string Name, string Text, string Answer, int Points, int Penalty, string? Photo, Crop Crop)
{
    public const string PhotoType = "photo";

    public bool IsReady() => Photo is not null && !string.IsNullOrWhiteSpace(Text) && !string.IsNullOrWhiteSpace(Answer);
}

public sealed record QuizSet(string Name, IReadOnlyList<Question> Questions);

/// <param name="Id">Name of the folder that holds the set.</param>
/// <param name="Readable">False when the files are damaged or come from a newer version of the application.</param>
public sealed record QuizSetSummary(string Id, string Name, int QuestionCount, int ReadyCount, bool Readable);

/// <summary>The request or the file is wrong; the message is for developers, not for users.</summary>
public sealed class InvalidQuizException(string message, Exception? inner = null) : Exception(message, inner);

public sealed class QuizNotFoundException(string message) : Exception(message);
