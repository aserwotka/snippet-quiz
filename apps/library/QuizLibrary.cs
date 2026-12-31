using System.IO.Compression;

namespace SnippetQuiz.Library;

/// <summary>
/// All question sets of the Game Master. Every set is a folder with a database and a media subfolder,
/// so it can be copied or backed up as it is. The library never erases the user's files: a removed set goes
/// to the recycle bin, and replaced media stay in the media folder (they are left out of an export).
/// </summary>
/// <param name="recycle">Moves a folder or a file to the recycle bin.</param>
public sealed class QuizLibrary(string root, Action<string> recycle)
{
    private const string MediaFolder = "media";
    private const long MaxMediaBytes = 200L * 1024 * 1024;
    private const long MaxImportBytes = 10L * 1024 * 1024 * 1024;
    private static readonly string[] ReservedNames =
        ["CON", "PRN", "AUX", "NUL", .. Enumerable.Range(1, 9).SelectMany(i => new[] { $"COM{i}", $"LPT{i}" })];

    private readonly Lock _lock = new();

    /// <summary>Kept next to the sets. Names of sets never begin with a dot, so the folder cannot be mistaken for one.</summary>
    public SessionStore Sessions { get; } = new(Path.Combine(root, ".sessions"), recycle);

    public IReadOnlyList<QuizSetSummary> List()
    {
        lock (_lock)
        {
            if (!Directory.Exists(root)) return [];
            return [.. new DirectoryInfo(root).EnumerateDirectories()
                .Where(d => !d.Name.StartsWith('.') && File.Exists(Path.Combine(d.FullName, QuizFile.FileName)))
                .Select(d => Summarize(d.Name))
                .OrderBy(s => s.Name, StringComparer.CurrentCultureIgnoreCase)];
        }
    }

    public QuizSetSummary Create(string name)
    {
        lock (_lock)
        {
            var set = new QuizSet(FreeName(name), []);
            QuizFile.Validate(set);
            var id = CreateFolder(set.Name);
            QuizFile.Write(DatabasePath(id), set);
            return Summarize(id);
        }
    }

    public QuizSet Open(string id)
    {
        lock (_lock) return QuizFile.Read(DatabasePath(id));
    }

    public void Save(string id, QuizSet set)
    {
        lock (_lock) QuizFile.Write(DatabasePath(id), set);
    }

    public void Recycle(string id)
    {
        lock (_lock) recycle(Folder(id));
    }

    /// <summary>Stores a new file and returns its name.</summary>
    public string AddMedia(string id, string extension, Stream content)
    {
        var name = $"{Guid.NewGuid():N}.{extension}";
        if (!QuizFile.IsMediaName(name)) throw new InvalidQuizException("Unsupported media type");
        if (content.Length > MaxMediaBytes) throw new InvalidQuizException("File too large");
        lock (_lock)
        {
            var folder = Path.Combine(Folder(id), MediaFolder);
            Directory.CreateDirectory(folder);
            using var file = new FileStream(Path.Combine(folder, name), FileMode.CreateNew, FileAccess.Write);
            content.CopyTo(file);
            return name;
        }
    }

    public Stream OpenMedia(string id, string name)
    {
        if (!QuizFile.IsMediaName(name)) throw new QuizNotFoundException("No such media");
        var path = Path.Combine(Folder(id), MediaFolder, name);
        if (!File.Exists(path)) throw new QuizNotFoundException("No such media");
        return new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
    }

    /// <summary>Writes the set to a single ZIP file. The archive is complete before it takes the chosen name.</summary>
    public void Export(string id, string destination)
    {
        lock (_lock)
        {
            var set = QuizFile.Read(DatabasePath(id));
            var unfinished = destination + ".part";
            // A new database, because the original one may contain paths of files on this computer.
            var database = Path.GetTempFileName();
            QuizFile.Write(database, WithoutSources(set));
            using (var zip = new ZipArchive(new FileStream(unfinished, FileMode.Create), ZipArchiveMode.Create))
            {
                zip.CreateEntryFromFile(database, QuizFile.FileName);
                // Media are already compressed.
                foreach (var file in FilesOf(set))
                    zip.CreateEntryFromFile(Path.Combine(Folder(id), MediaFolder, file), $"{MediaFolder}/{file}", CompressionLevel.NoCompression);
            }
            File.Delete(database);
            // The user has confirmed replacing an existing file in the save dialog.
            File.Move(unfinished, destination, overwrite: true);
        }
    }

    /// <summary>
    /// Adds a set received from someone else, always as a new one. The archive is untrusted: only the expected
    /// files are taken out, and the database is read, checked and written anew instead of being used directly.
    /// </summary>
    public QuizSetSummary Import(string archive)
    {
        lock (_lock)
        {
            try
            {
                using var zip = ZipFile.OpenRead(archive);
                ZipArchiveEntry Entry(string name) => zip.GetEntry(name) ?? throw new InvalidQuizException($"Missing file: {name}");

                var set = WithoutSources(ReadDatabase(Entry(QuizFile.FileName)));
                var files = FilesOf(set).ToDictionary(file => file, file => Entry($"{MediaFolder}/{file}"));
                // Everything is checked before the first file is written. .NET never unpacks more than the declared length.
                if (files.Values.Any(f => f.Length > MaxMediaBytes) || files.Values.Sum(f => f.Length) > MaxImportBytes)
                    throw new InvalidQuizException("File too large");

                set = set with { Name = FreeName(set.Name) };
                var id = CreateFolder(set.Name);
                foreach (var (file, entry) in files) entry.ExtractToFile(Path.Combine(root, id, MediaFolder, file));
                // Written last: without a database the folder is not a set, so an interrupted import is never listed.
                QuizFile.Write(DatabasePath(id), set);
                return Summarize(id);
            }
            catch (InvalidDataException e)
            {
                throw new InvalidQuizException("Not a valid ZIP file", e);
            }
        }
    }

    private static QuizSet ReadDatabase(ZipArchiveEntry entry)
    {
        if (entry.Length > MaxMediaBytes) throw new InvalidQuizException("File too large");
        var temporary = Path.GetTempFileName();
        try
        {
            entry.ExtractToFile(temporary, overwrite: true);
            return QuizFile.Read(temporary);
        }
        finally
        {
            File.Delete(temporary);
        }
    }

    private static IEnumerable<string> FilesOf(QuizSet set) => set.Questions.SelectMany(q => q.Files()).Distinct();

    private static QuizSet WithoutSources(QuizSet set) =>
        set with { Questions = [.. set.Questions.Select(q => q.Clip is null ? q : q with { Clip = q.Clip with { Source = null } })] };

    private QuizSetSummary Summarize(string id)
    {
        try
        {
            var set = QuizFile.Read(DatabasePath(id));
            var ready = set.Questions.Where(q => q.IsReady()).ToList();
            return new QuizSetSummary(id, set.Name, set.Questions.Count, ready.Count, true, [.. new[] { 1, 2, 3 }.Select(level => ready.Count(q => (q.Level ?? set.Level) == level))]);
        }
        catch (InvalidQuizException)
        {
            return new QuizSetSummary(id, id, 0, 0, false, [0, 0, 0]);
        }
    }

    /// <summary>Accepts only a direct subfolder of the library.</summary>
    private string Folder(string id)
    {
        var path = Path.Combine(root, id);
        if (id.Length == 0 || id.StartsWith('.') || id != Path.GetFileName(id) || !Directory.Exists(path))
            throw new QuizNotFoundException("No such question set");
        return path;
    }

    private string DatabasePath(string id) => Path.Combine(Folder(id), QuizFile.FileName);

    private string FreeName(string name)
    {
        name = name.Trim();
        var taken = List().Select(s => s.Name).ToHashSet(StringComparer.CurrentCultureIgnoreCase);
        var candidate = name;
        for (var i = 2; taken.Contains(candidate); i++)
        {
            var suffix = $" ({i})";
            candidate = name[..Math.Min(name.Length, 80 - suffix.Length)] + suffix;
        }
        return candidate;
    }

    /// <summary>Folder names contain only letters, digits and hyphens: no spaces.</summary>
    private string CreateFolder(string name)
    {
        var words = new string([.. name.Select(c => char.IsLetterOrDigit(c) ? c : ' ')]).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var basis = string.Join('-', words);
        if (basis.Length > 60) basis = basis[..60];
        if (basis.Length == 0 || ReservedNames.Contains(basis, StringComparer.OrdinalIgnoreCase)) basis = $"quiz-{basis}".TrimEnd('-');
        var candidate = basis;
        for (var i = 2; Path.Exists(Path.Combine(root, candidate)); i++) candidate = $"{basis}-{i}";
        Directory.CreateDirectory(Path.Combine(root, candidate, MediaFolder));
        return candidate;
    }
}
