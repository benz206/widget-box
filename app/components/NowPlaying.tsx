import type { NowPlaying as Track } from "@/lib/api/spotify";
import type { CornerVisibility } from "@/lib/storage/dashboard";
import Icon from "@/app/components/ui/Icon";
import { formatClock } from "@/app/components/widgets/kit";
import { useNowPlaying, useProgress } from "@/lib/widgets/system/spotify";

function Card({ track, visibility }: { track: Track; visibility: CornerVisibility }) {
  const progress = useProgress(track);
  const Root = track.url ? "a" : "div";
  return (
    <Root
      {...(track.url && {
        href: track.url,
        target: "_blank",
        rel: "noopener noreferrer",
        title: "Open in Spotify",
        "aria-label": `${track.title} by ${track.artist}, open in Spotify`,
      })}
      className="now-playing corner-card material squircle animate-fade-in focus-ring"
      data-paused={track.playing ? undefined : true}
      data-visibility={visibility}
    >
      {track.art ? <img src={track.art} alt="" /> : <span className="now-playing-art" />}
      <div className="now-playing-body">
        <div className="now-playing-head">
          <div className="now-playing-text">
            <strong className="truncate">{track.title}</strong>
            <span className="truncate">{track.artist}</span>
          </div>
          {track.playing ? (
            <span className="now-playing-eq">
              <i />
              <i />
              <i />
              <span className="sr-only">Playing</span>
            </span>
          ) : (
            <>
              <Icon name="pause" size={14} />
              <span className="sr-only">Paused</span>
            </>
          )}
        </div>
        <div className="now-playing-progress tabular">
          <span>{formatClock(progress / 1000)}</span>
          <span className="now-playing-track" aria-hidden>
            <span style={{ width: `${Math.min(100, (progress / track.durationMs) * 100)}%` }} />
          </span>
          <span>{formatClock(track.durationMs / 1000)}</span>
        </div>
      </div>
    </Root>
  );
}

export default function NowPlaying({ visibility }: { visibility: CornerVisibility }) {
  const { data: track } = useNowPlaying();
  return track ? <Card track={track} visibility={visibility} /> : null;
}
