using System.Text.Json;
using Jellyfin.Plugin.Danmaku.Sources;

var show = new TitleMetadata("星轨乐队！", "星の軌跡！", "synthetic", 2022, false, 1, 1, false);
var movie = Work("星轨乐队（上）(2025)【电影】from bilibili", "电影", 10014, "【bilibili1】 中文版");
var correct = Work("星轨乐队！(2022)【动漫】from bilibili", "动漫", 10002, "【bilibili1】 第1话 新的开始");
var alternative = Work("星轨乐队！(2022)【动漫】from qq", "动漫", 30002, "【qq1】 第1话");
Check(show, [movie, correct, alternative], "matched", 10002, 30002);
Check(show, [correct, alternative, Work("星轨乐队！(2022)【动漫】from bahamut", "动漫", 40002, "第1集"),
    Work("星轨乐队！(2022)【动漫】from iqiyi", "动漫", 50002, "第1集")], "matched", 10002, 30002, 40002);
Check(show with { Season = 2 }, [movie, correct], "unmatched");
Check(show with { Season = 2 }, [Work("星轨乐队！第二季", "动漫", 21001, "第1话")], "matched", 21001);
Check(show with { Season = 0 }, [correct], "unmatched");
Check(show with { MultiEpisode = true }, [correct], "unmatched");
Check(show, [correct, Work("星轨乐队！(2022)【动漫】from bilibili", "动漫", 45001, "第1话"), alternative], "ambiguous");
Check(show with { Year = 2015 }, [correct], "unmatched");
Check(show, [Work(show.OriginalTitle, "动漫", 33, "S01E01")], "matched", 33);
Check(show with { EpisodeNumber = 2 }, [Work(show.Title, "动漫", 9, "第2话")], "matched", 9);
Check(show with { IsMovie = true, Season = null, EpisodeNumber = null }, [correct], "unmatched");
Console.WriteLine("Source matcher regression fixtures passed.");

static object Work(string animeTitle, string typeDescription, int id, string episodeTitle) =>
    new { animeTitle, typeDescription, episodes = new[] { new { episodeId = id, episodeTitle } } };

static void Check(TitleMetadata metadata, object[] animes, string status, params long[] ids)
{
    var json = JsonSerializer.SerializeToElement(new { animes });
    var result = SourceMatch.Choose(json, metadata, false);
    var actual = result.Preferred.Select(c => c.EpisodeId);
    if (result.Status != status || !actual.SequenceEqual(ids))
        throw new Exception($"Expected {status} [{string.Join(",", ids)}], got {result.Status} [{string.Join(",", actual)}]");
}
