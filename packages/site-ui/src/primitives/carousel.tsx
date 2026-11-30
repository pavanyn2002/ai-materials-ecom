'use client';
// Carousel (ADR-0025 D2, D5): Embla's engine with our own ARIA. The region is a labelled carousel,
// each slide a labelled group ("2 of 5"), and the buttons say what they do. It never moves by
// itself: there is no autoplay, so nothing moves under reduced motion or while one reads.
import useEmblaCarousel from 'embla-carousel-react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Children, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from './button';
import { cn } from './cn';

export interface CarouselLabels {
  previous: string;
  next: string;
  /** A slide's name, e.g. "2 of 5". */
  slide: (index: number, count: number) => string;
}

export interface CarouselProps {
  /** The carousel's name, read before its slides. */
  label: string;
  children: ReactNode;
  labels?: CarouselLabels;
  /** How many slides show at once from the `sm` breakpoint up (one on a phone). */
  perView?: 1 | 2 | 3 | 4;
  className?: string;
}

const DEFAULT_LABELS: CarouselLabels = {
  previous: 'Previous slide',
  next: 'Next slide',
  slide: (index, count) => `${index} of ${count}`,
};

const BASIS = { 1: 'sm:basis-full', 2: 'sm:basis-1/2', 3: 'sm:basis-1/3', 4: 'sm:basis-1/4' };

export function Carousel({
  label,
  children,
  labels = DEFAULT_LABELS,
  perView = 1,
  className,
}: CarouselProps) {
  const slides = Children.toArray(children);
  const [viewport, api] = useEmblaCarousel({ align: 'start', containScroll: 'trimSnaps' });
  const [canPrevious, setCanPrevious] = useState(false);
  const [canNext, setCanNext] = useState(slides.length > 1);

  const update = useCallback(() => {
    if (!api) return;
    setCanPrevious(api.canScrollPrev());
    setCanNext(api.canScrollNext());
  }, [api]);

  useEffect(() => {
    if (!api) return;
    update();
    api.on('select', update).on('reInit', update);
    return () => {
      api.off('select', update).off('reInit', update);
    };
  }, [api, update]);

  return (
    <section
      data-ds
      aria-roledescription="carousel"
      aria-label={label}
      className={cn('relative flex flex-col gap-3', className)}
    >
      <div ref={viewport} className="overflow-hidden">
        <div className="flex touch-pan-y gap-4">
          {slides.map((slide, i) => (
            <div
              key={i}
              role="group"
              aria-roledescription="slide"
              aria-label={labels.slide(i + 1, slides.length)}
              className={cn('min-w-0 shrink-0 grow-0 basis-full', BASIS[perView])}
            >
              {slide}
            </div>
          ))}
        </div>
      </div>
      {slides.length > 1 ? (
        <div className="flex justify-end gap-2">
          <Button
            tone="outline"
            size="icon"
            aria-label={labels.previous}
            isDisabled={!canPrevious}
            onPress={() => api?.scrollPrev()}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            tone="outline"
            size="icon"
            aria-label={labels.next}
            isDisabled={!canNext}
            onPress={() => api?.scrollNext()}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      ) : null}
    </section>
  );
}
