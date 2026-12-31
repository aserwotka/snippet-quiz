namespace SnippetQuiz.Library;

/// <summary>The part of the photo shown as the question, in fractions of its size.</summary>
public sealed record Crop(double X, double Y, double Width, double Height);

/// <summary>A piece cut out of a film or a recording, stored in the media folder. Times are seconds in the original file.</summary>
public sealed record Fragment(string File, double Start, double End);

/// <param name="Source">Path of the original file on this computer, used for changing the fragments. Never exported.</param>
public sealed record Clip(Fragment Question, Fragment Answer, string? Source);

/// <summary>Rules of a multiple choice question. The correct option is the question's answer.</summary>
/// <param name="TimeLimit">Seconds; 0 means no limit.</param>
/// <param name="Points">For the first, second... correct answer; further players get the last value.</param>
public sealed record Choice(IReadOnlyList<string> Wrong, int TimeLimit, IReadOnlyList<int> Points);

/// <summary>A question as edited. Drafts may be incomplete: see <see cref="IsReady"/>.</summary>
/// <param name="Name">Optional label for the Game Master; never shown to players.</param>
/// <param name="Photo">File name in the media folder of the set; only in photo questions.</param>
/// <param name="Clip">Only in video and audio questions.</param>
/// <param name="Choice">Null in questions answered aloud. A multiple choice question may have no media.</param>
/// <param name="Level">Difficulty from 1 to 3; null means the same as the set.</param>
public sealed record Question(
    string Id, string Type, string Name, string Text, string Answer, int Points, int Penalty, string? Photo, Crop Crop, Clip? Clip, Choice? Choice, int? Level = null)
{
    public const string PhotoType = "photo", VideoType = "video", AudioType = "audio";

    /// <summary>Names of all media files used by the question.</summary>
    public IEnumerable<string> Files() =>
        Photo is not null ? [Photo] : Clip is not null ? new[] { Clip.Question.File, Clip.Answer.File }.Distinct() : [];

    public bool IsReady()
    {
        if (string.IsNullOrWhiteSpace(Text) || string.IsNullOrWhiteSpace(Answer)) return false;
        if (Choice is null) return Photo is not null || Clip is not null;
        // Two equal options could not be told apart.
        var options = Choice.Wrong.Append(Answer).Select(o => o.Trim()).ToList();
        return options.All(o => o.Length > 0) && options.Distinct(StringComparer.CurrentCultureIgnoreCase).Count() == options.Count;
    }
}

/// <param name="OrderPoints">For a multiple choice question; null for one answered aloud.</param>
/// <param name="Set">Name of the folder of the question set.</param>
public sealed record SessionQuestion(string Set, string Id, int Points, int Penalty, IReadOnlyList<int>? OrderPoints);

public sealed record SessionPlayer(string Id, string Key, string Nick, string Avatar, int Score);

public sealed record SessionSettings(int CountdownSeconds, int LockoutSeconds, bool CountdownAfterWrong);

/// <summary>A game that can be continued later. It only refers to question sets and never changes them.</summary>
/// <param name="Code">Kept, so that players return with the same link.</param>
/// <param name="Secret">Proves to the signalling service that the code is ours.</param>
/// <param name="Completed">How many of the first questions have been played.</param>
/// <param name="Questions">In the order of the game, with their scoring in this session.</param>
public sealed record Session(
    string Name, string Code, string Secret, int Completed, SessionSettings Settings,
    IReadOnlyList<SessionPlayer> Players, IReadOnlyList<SessionQuestion> Questions, bool Tournament = false);

public sealed record SessionScore(string Nick, string Avatar, int Score);

/// <param name="Readable">False when the file is damaged or comes from a newer version of the application.</param>
public sealed record SessionSummary(string Id, string Name, DateTime SavedAt, int Completed, int Total, IReadOnlyList<SessionScore> Players, bool Readable);

/// <param name="Level">Difficulty of the questions without their own: 1 (the easiest) to 3.</param>
public sealed record QuizSet(string Name, IReadOnlyList<Question> Questions, int Level = 1);

/// <param name="Id">Name of the folder that holds the set.</param>
/// <param name="Readable">False when the files are damaged or come from a newer version of the application.</param>
/// <param name="ReadyByLevel">Complete questions on each level, from the easiest.</param>
public sealed record QuizSetSummary(string Id, string Name, int QuestionCount, int ReadyCount, bool Readable, IReadOnlyList<int> ReadyByLevel);

/// <summary>The request or the file is wrong; the message is for developers, not for users.</summary>
public sealed class InvalidQuizException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>FFmpeg is not installed.</summary>
public sealed class MissingToolException(string message, Exception inner) : Exception(message, inner);

public sealed class QuizNotFoundException(string message) : Exception(message);
