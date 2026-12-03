using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Jellyfin.Plugin.Danmaku.Sources;

public sealed record TitleMetadata(string Title, string OriginalTitle, string? TmdbId, int? Year, bool IsMovie,
    int? Season, int? EpisodeNumber, bool MultiEpisode);

public sealed record Candidate(
    [property:JsonPropertyName("episodeId")] long EpisodeId,
    [property:JsonPropertyName("title")] string Title,
    [property:JsonPropertyName("episodeTitle")] string EpisodeTitle);
internal sealed record MatchResult(string Status, IReadOnlyList<Candidate> Preferred, IReadOnlyList<Candidate> Candidates);

internal static partial class SourceMatch
{
    [GeneratedRegex(@"(?:\bseason\s*|\bs)(\d{1,2})(?!\d)|第\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[季期]|\b(\d{1,2})(?:st|nd|rd|th)\s+season\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SeasonPattern();
    [GeneratedRegex(@"(?:第\s*0*(\d+)\s*[集話话回]|(?:^|\s|S\d{1,2})E(?:P(?:ISODE)?)?\s*0*(\d+)(?!\d)|^\s*0*(\d+)(?:\s|$|[.、:：-]))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex EpisodePattern();
    [GeneratedRegex(@"[（(\[]((?:19|20)\d{2})[）)\]]")]
    private static partial Regex YearPattern();

    // Some compatible services label each provider result, e.g. "标题(2022)【动漫】from bilibili".
    [GeneratedRegex(@"【(?<category>[^】]{1,24})】\s*from\s+(?<platform>[\w-]{1,32})\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ProviderSuffix();
    [GeneratedRegex(@"^\s*【[^】]+】\s*")]
    private static partial Regex EpisodeProviderPrefix();

    private static int? SeasonNumber(string raw)
    {
        if (int.TryParse(raw, out var n)) return n;
        const string digits = "零一二三四五六七八九";
        var ten = raw.IndexOf('十');
        if (ten >= 0)
        {
            var a = ten == 0 ? 1 : digits.IndexOf(raw[0]);
            var b = ten == raw.Length - 1 ? 0 : digits.IndexOf(raw[^1]);
            return a > 0 && b >= 0 ? a * 10 + b : null;
        }
        return raw.Length == 1 && digits.IndexOf(raw[0]) > 0 ? digits.IndexOf(raw[0]) : null;
    }

    private static (string Key, int? Season, int? Year) Analyze(string input)
    {
        var text = input.Normalize(NormalizationForm.FormKC);
        var season = SeasonPattern().Match(text);
        int? index = season.Success ? SeasonNumber(season.Groups.Cast<Group>().Skip(1).First(g => g.Success).Value) : null;
        var year = YearPattern().Match(text);
        int? number = year.Success ? int.Parse(year.Groups[1].Value, CultureInfo.InvariantCulture) : null;
        var key = new string(YearPattern().Replace(SeasonPattern().Replace(text, ""), "").Where(char.IsLetterOrDigit).ToArray()).ToUpperInvariant();
        return (key, index, number);
    }

    public static MatchResult Choose(JsonElement root, TitleMetadata item, bool authoritativeTmdb)
    {
        var names = new[] { item.Title, item.OriginalTitle }.Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => Analyze(s).Key).ToHashSet(StringComparer.Ordinal);
        var candidates = new Dictionary<long,Candidate>();
        var matches = new Dictionary<long,Candidate>();
        if (!root.TryGetProperty("animes", out var list) || list.ValueKind != JsonValueKind.Array)
            return new("unmatched", [], []);
        var identities = new Dictionary<long,(string Key, string Platform)>();
        foreach (var anime in list.EnumerateArray())
        {
            if (anime.ValueKind != JsonValueKind.Object) continue;
            string title = Text(anime, "animeTitle");
            var suffix = ProviderSuffix().Match(title);
            var candidate = Analyze(ProviderSuffix().Replace(title, ""));
            string type = Text(anime, "type").ToLowerInvariant();
            string category = Text(anime, "typeDescription");
            var movieLabel = category is "电影" or "電影" or "剧场版" or "劇場版"
                || suffix.Groups["category"].Value is "电影" or "電影" or "剧场版" or "劇場版";
            bool movie = type is "movie" or "jpmovie" or "tmdbmovie" || movieLabel;
            var isCorrectType = item.IsMovie ? movie : !movie;
            bool sameWork = title.Length > 0 && (authoritativeTmdb || names.Contains(candidate.Key));
            if ((item.IsMovie || item.Season is 1) && candidate.Year is int year && item.Year is int expected && year != expected)
                sameWork = false;
            if (!anime.TryGetProperty("episodes", out var eps) || eps.ValueKind != JsonValueKind.Array) continue;
            foreach (var ep in eps.EnumerateArray())
            {
                if (ep.ValueKind != JsonValueKind.Object || !long.TryParse(Text(ep, "episodeId"), out var id) || id <= 0) continue;
                var epTitle = Text(ep, "episodeTitle");
                var row = new Candidate(id, title, epTitle);
                candidates.TryAdd(id, row);
                if (!sameWork || !isCorrectType || item.MultiEpisode) continue;
                if (!item.IsMovie)
                {
                    var season = candidate.Season ?? Analyze(epTitle).Season;
                    // TMDB's television ID covers every season. Never map e.g. S02E01
                    // to an unlabelled S01E01 or use an array index as an episode number.
                    if (item.Season is not > 0 || (season ?? 1) != item.Season || item.EpisodeNumber is not > 0) continue;
                    if (!int.TryParse(Text(ep, "episodeNumber"), out var number))
                    {
                        var parsed = EpisodePattern().Match(epTitle);
                        if (!parsed.Success || !int.TryParse(parsed.Groups.Cast<Group>().Skip(1).First(g => g.Success).Value, out number)) continue;
                    }
                    if (number != item.EpisodeNumber) continue;
                }
                matches.TryAdd(id, row);
                if (suffix.Success && candidate.Year.HasValue)
                {
                    // Different providers frequently carry the same episode. Multiple versions at the
                    // same provider remain ambiguous. For films also distinguish language/cut labels.
                    var edition = item.IsMovie ? Analyze(EpisodeProviderPrefix().Replace(epTitle, "")).Key : "";
                    identities.TryAdd(id, ($"{candidate.Key}/{candidate.Year}/{candidate.Season ?? 1}/{item.EpisodeNumber}/{edition}",
                        suffix.Groups["platform"].Value.ToLowerInvariant()));
                }
            }
        }
        var truncated = root.TryGetProperty("hasMore", out var more) && more.ValueKind == JsonValueKind.True;
        var sameAcrossProviders = matches.Count > 1 && identities.Count == matches.Count
            && identities.Values.Select(i => i.Key).Distinct().Count() == 1
            && identities.Values.Select(i => i.Platform).Distinct().Count() == matches.Count;
        var status = matches.Count == 0 ? "unmatched" : !truncated && (matches.Count == 1 || sameAcrossProviders) ? "matched" : "ambiguous";
        return new(status, status == "matched" ? matches.Values.Take(3).ToArray() : [], candidates.Values.Take(150).ToArray());
    }

    internal static string Text(JsonElement obj, string name) => obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(name, out var v)
        && v.ValueKind is JsonValueKind.String or JsonValueKind.Number ? v.ToString() : "";
}
