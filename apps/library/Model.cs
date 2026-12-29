namespace SnippetQuiz.Library;

/// <summary>The part of the photo shown as the question, in fractions of its size.</summary>
public sealed record Crop(double X, double Y, double Width, double Height);

/// <summary>A piece cut out of a film or a recording, stored in the media folder. Times are seconds in the original file.</summary>
public sealed record Fragment(string File, double Start, double End);

/// <param name="Source">Path of the original file on this computer, used for changing the fragments. Never exported.</param>
public sealed record Clip(Fragment Question, Fragment Answer, string? Source);

/// <summary>A question as edited. Drafts may be incomplete: see <see cref="IsReady"/>.</summary>
/// <param name="Name">Optional label for the Game Master; never shown to players.</param>
/// <param name="Photo">File name in the media folder of the set; only in photo questions.</param>
/// <param name="Clip">Only in video and audio questions.</param>
public sealed record Question(
    string Id, string Type, string Name, string Text, string Answer, int Points, int Penalty, string? Photo, Crop Crop, Clip? Clip)
{
    public const string PhotoType = "photo", VideoType = "video", AudioType = "audio";

    /// <summary>Names of all media files used by the question.</summary>
    public IEnumerable<string> Files() =>
        Photo is not null ? [Photo] : Clip is not null ? new[] { Clip.Question.File, Clip.Answer.File }.Distinct() : [];

    public bool IsReady() => (Photo is not null || Clip is not null) && !string.IsNullOrWhiteSpace(Text) && !string.IsNullOrWhiteSpace(Answer);
}

public sealed record QuizSet(string Name, IReadOnlyList<Question> Questions);

/// <param name="Id">Name of the folder that holds the set.</param>
/// <param name="Readable">False when the files are damaged or come from a newer version of the application.</param>
public sealed record QuizSetSummary(string Id, string Name, int QuestionCount, int ReadyCount, bool Readable);

/// <summary>The request or the file is wrong; the message is for developers, not for users.</summary>
public sealed class InvalidQuizException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>FFmpeg is not installed.</summary>
public sealed class MissingToolException(string message, Exception inner) : Exception(message, inner);

public sealed class QuizNotFoundException(string message) : Exception(message);
