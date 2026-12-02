import React, { useState, useEffect } from 'react';
import { cinemaDate, releaseMonth } from '../../utils/cinemaCalendar';
import { getMoviesCached, getCinemasCached, getCachedData } from '../../services/clientDataCache';
import { resolveCanonicalCinema } from '../../constants/cinemas';
import HomeHeroBanner from '../../components/home/HomeHeroBanner';
import HomeQuickBooking from '../../components/home/HomeQuickBooking';
import HomeMovieTabs from '../../components/home/HomeMovieTabs';
import HomeBrandShowcase from '../../components/home/HomeBrandShowcase';

const formatAndSortMovies = (rawMovies = []) => {
  const formattedMovies = rawMovies.map((m) => ({
    id: m.id || m._id?.toString(),
    title: m.title,
    slug: m.slug,
    genre: m.genre || 'Hành động, Phiêu lưu',
    ageRating: m.ageRating || 'T16',
    ageDescription:
      m.ageRating === 'P'
        ? 'Phim dành cho mọi lứa tuổi'
        : `Phim cấm khán giả dưới ${m.ageRating ? m.ageRating.replace('T', '') : 16} tuổi`,
    techFormat:
      m.techFormat ||
      (Array.isArray(m.formats) && m.formats.length > 0
        ? m.formats[m.formats.length - 1]
        : 'IMAX'),
    rating: m.rating != null && Number.isFinite(Number(m.rating)) ? Number(m.rating).toFixed(1) : null,
    ratingCount: m.ratingCount || '0 lượt đánh giá',
    verifiedRatingCount: Number.isFinite(Number(m.verifiedRatingCount)) ? Number(m.verifiedRatingCount) : 0,
    duration: m.duration || 120,
    formats: Array.isArray(m.formats) && m.formats.length > 0 ? m.formats : ['2D', '3D', 'IMAX'],
    poster: m.poster || m.posterUrl || '/logo-cinema.png',
    posterUrl: m.posterUrl || m.poster,
    bannerUrl: m.bannerUrl || '',
    trailerUrl: m.trailerUrl || '',
    description: m.description || '',
    status: m.status || 'NOW_SHOWING',
    releaseStatus: m.releaseStatus,
    saleStatus: m.saleStatus,
    releaseDate: m.releaseDate,
    releaseMonths: m.releaseMonths,
    firstShowtimeId: m.firstShowtimeId,
    showtimes: Array.isArray(m.showtimes) ? m.showtimes : [],
  }));

  const currentMonth = cinemaDate().slice(0, 7);
  const rank = (movie) => {
    const month = releaseMonth(movie);
    if (month === currentMonth) return 0;
    return month > currentMonth ? 1 : 2;
  };
  return [...formattedMovies].sort((a, b) => rank(a) - rank(b)
    || cinemaDate(a.releaseDate).localeCompare(cinemaDate(b.releaseDate)));
};

const HomePage = () => {
  const cachedMovies = getCachedData('GET:/movies');
  const initialCachedMovies = cachedMovies.isFresh ? cachedMovies.data : null;
  const initialSortedMovies = initialCachedMovies ? formatAndSortMovies(initialCachedMovies) : [];
  const initialCachedCinemas = getCachedData('GET:/cinemas?').data;

  const [moviesList, setMoviesList] = useState(initialSortedMovies);
  const [cinemas, setCinemas] = useState(initialCachedCinemas ? [resolveCanonicalCinema(initialCachedCinemas)] : []);
  const [movieStatus, setMovieStatus] = useState(initialCachedMovies ? 'ready' : 'loading');

  // Hero Banner Slider State
  const [heroIndex, setHeroIndex] = useState(0);
  const [isHoveringHero, setIsHoveringHero] = useState(false);

  // Quick Booking Bar State (cố định cụm rạp duy nhất D'AVENOR Thanh Khê Plaza)
  const [selectedMovieId, setSelectedMovieId] = useState(() =>
    initialSortedMovies.length > 0 ? String(initialSortedMovies[0].id) : ''
  );
  const [selectedTheater, setSelectedTheater] = useState(() => resolveCanonicalCinema(initialCachedCinemas).name);
  const [selectedDate, setSelectedDate] = useState('Hôm nay');
  const [selectedShowtimeId, setSelectedShowtimeId] = useState('');

  useEffect(() => {
    let isMounted = true;
    let timer;
    const fetchMovies = async () => {
      let nextDelay = 60000;
      try {
        const rawMovies = await getMoviesCached({ force: true });
        if (!isMounted) return;
        const sortedMovies = formatAndSortMovies(rawMovies);
        setMoviesList(sortedMovies);
        setHeroIndex(index => index < sortedMovies.length ? index : 0);
        setMovieStatus('ready');
        if (sortedMovies.length > 0) {
          setSelectedMovieId(prev => prev || String(sortedMovies[0].id));
        }
      } catch {
        nextDelay = 5000;
        if (isMounted) {
          setMoviesList([]);
          setMovieStatus('error');
        }
      } finally {
        if (isMounted) timer = window.setTimeout(fetchMovies, nextDelay);
      }
    };
    fetchMovies();
    getCinemasCached().then(rawCinemas => {
      if (!isMounted) return;
      const canonical = resolveCanonicalCinema(rawCinemas);
      setCinemas([canonical]);
      setSelectedTheater(canonical.name);
    }).catch(err => console.warn('Lỗi tải dữ liệu rạp từ máy chủ:', err.message));
    return () => {
      isMounted = false;
      window.clearTimeout(timer);
    };
  }, []);

  const featuredMovies = moviesList.filter(movie => (movie.releaseStatus || movie.status) !== 'ENDED');
  const firstFeaturedId = featuredMovies[0]?.id;
  useEffect(() => setHeroIndex(0), [firstFeaturedId]);

  // Tự động chuyển phim trên banner sau mỗi 6 giây (Tạm dừng khi di chuột)
  useEffect(() => {
    if (featuredMovies.length <= 1 || isHoveringHero) return;
    const interval = setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % featuredMovies.length);
    }, 6000);
    return () => clearInterval(interval);
  }, [featuredMovies.length, isHoveringHero]);

  const handleNextHero = () => {
    if (featuredMovies.length === 0) return;
    setHeroIndex((prev) => (prev + 1) % featuredMovies.length);
  };

  const handlePrevHero = () => {
    if (featuredMovies.length === 0) return;
    setHeroIndex((prev) => (prev - 1 + featuredMovies.length) % featuredMovies.length);
  };

  const handleSelectHero = (idx) => {
    setHeroIndex(idx);
  };

  return (
    <div className="bg-[var(--bg-main)] text-[var(--text-main)] min-h-screen">
      {/* 1. HERO SECTION: CINEMATIC BILLBOARD BANNER WITH CAROUSEL */}
      <HomeHeroBanner
        moviesList={featuredMovies}
        movieStatus={movieStatus}
        heroIndex={heroIndex < featuredMovies.length ? heroIndex : 0}
        onPrevHero={handlePrevHero}
        onNextHero={handleNextHero}
        onSelectHero={handleSelectHero}
        setIsHoveringHero={setIsHoveringHero}
      />

      {/* 2. FLOATING QUICK BOOKING BAR (THANH ĐẶT VÉ NHANH) */}
      <HomeQuickBooking
        moviesList={moviesList}
        cinemas={cinemas}
        selectedMovieId={selectedMovieId}
        setSelectedMovieId={setSelectedMovieId}
        selectedTheater={selectedTheater}
        setSelectedTheater={setSelectedTheater}
        selectedDate={selectedDate}
        setSelectedDate={setSelectedDate}
        selectedShowtimeId={selectedShowtimeId}
        setSelectedShowtimeId={setSelectedShowtimeId}
      />

      {/* 3. TABS PHIM: ĐANG CHIẾU / SẮP CHIẾU / SUẤT CHIẾU ĐẶC BIỆT */}
      <HomeMovieTabs moviesList={moviesList} />

      {/* 4. SHOWCASE THƯƠNG HIỆU: CÔNG NGHỆ RẠP, HỘI VIÊN & ĐỐI TÁC */}
      <HomeBrandShowcase />
    </div>
  );
};

export default HomePage;
