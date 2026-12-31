import styles from "./vinyl-record.module.css";

interface VinylRecordProps {
  playing: boolean;
  tv?: boolean;
  className?: string;
}

/** Decorative disc. The parent control owns playback and its accessible label. */
export function VinylRecord({ playing, tv = false, className = "" }: VinylRecordProps) {
  return (
    <span
      aria-hidden="true"
      className={`${styles.record} ${tv ? styles.tv : ""} ${className}`}
      data-playing={playing}
    >
      <span className={styles.label} />
    </span>
  );
}
