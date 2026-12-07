import React from 'react';
import { Music } from 'lucide-react';

interface HeroBannerProps {
  isAuthenticated: boolean;
  onSpotifyLogin: () => void;
}

export const HeroBanner: React.FC<HeroBannerProps> = ({
  isAuthenticated,
  onSpotifyLogin,
}) => {
  if (isAuthenticated) {
    return (
      <section className="pt-1 pb-1">
        <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight">
          Live scelti <span className="text-accent-primary">per te</span>
        </h1>
      </section>
    );
  }

  return (
    <section className="rounded-3xl border border-border-active bg-gradient-to-br from-[#1c3440] via-card to-surface px-5 py-7 sm:px-8 sm:py-10 space-y-4">
      <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-white leading-none">
        Musica dal vivo <span className="text-accent-primary">vicino a te</span>
      </h1>

      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-sm sm:text-base text-text-secondary leading-relaxed">
            Esplora i concerti della zona. Collega Spotify per scoprire quelli più affini ai tuoi ascolti recenti.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            onClick={onSpotifyLogin}
            className="inline-flex whitespace-nowrap items-center space-x-2 px-6 py-2.5 rounded-full bg-accent-primary hover:bg-accent-primary-hover text-on-accent font-bold text-xs sm:text-sm shadow-accent disabled:opacity-50"
          >
            <Music className="w-4 h-4 stroke-[2.5]" />
            <span>Accedi con Spotify</span>
          </button>
        </div>
      </div>
    </section>
  );
};
