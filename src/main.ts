// Apify SDK - toolkit for building Apify Actors (Read more at https://docs.apify.com/sdk/js/).
import { Actor } from 'apify';
// Web scraping and browser automation library (Read more at https://crawlee.dev)
import { CheerioCrawler, log } from 'crawlee';

// The init() call configures the Actor for its environment. It's recommended to start every Actor with an init().
await Actor.init();

interface Input {
    language?: string;
    dateRange?: 'daily' | 'weekly' | 'monthly';
    spokenLanguage?: string;
    maxItems?: number;
    proxyConfiguration?: Record<string, unknown>;
}

interface Repository {
    owner: string;
    repositoryName: string;
    fullName: string;
    url: string;
    description: string;
    language: string;
    stars: number;
    forks: number;
    starsToday: number;
    builtBy: Array<{ username: string; profileUrl: string }>;
    scrapedAt: string;
}

try {
    // Get input from the Actor
    const input = (await Actor.getInput<Input>()) ?? {};
    const {
        language = '',
        dateRange = 'daily',
        spokenLanguage = '',
        maxItems = 25,
        proxyConfiguration,
    } = input;

    log.info('Starting GitHub Trending Scraper', { language, dateRange, spokenLanguage, maxItems });

    // Build the GitHub trending URL with filters
    let trendingUrl = 'https://github.com/trending';

    if (language) {
        trendingUrl += `/${encodeURIComponent(language.toLowerCase())}`;
    }

    const params = new URLSearchParams();
    if (dateRange === 'weekly') {
        params.append('since', 'weekly');
    } else if (dateRange === 'monthly') {
        params.append('since', 'monthly');
    }

    if (spokenLanguage) {
        params.append('spoken_language_code', spokenLanguage.toLowerCase());
    }

    const queryString = params.toString();
    if (queryString) {
        trendingUrl += `?${queryString}`;
    }

    log.info(`Scraping URL: ${trendingUrl}`);

    // Create proxy configuration if provided
    const proxyConfig = await Actor.createProxyConfiguration(proxyConfiguration);

    let itemsScraped = 0;

    // Create a CheerioCrawler - GitHub trending is server-side rendered, no need for browser
    const crawler = new CheerioCrawler({
        proxyConfiguration: proxyConfig,
        maxRequestsPerCrawl: 1, // We only need to scrape the trending page once

        requestHandler: async ({ $, request, log }) => {
            log.info(`Processing ${request.url}`);

            // Extract all repository items from the page
            const repositories: Repository[] = [];

            $('article.Box-row').each((index, element) => {
                // Stop if we've reached maxItems (0 means unlimited)
                if (maxItems > 0 && itemsScraped >= maxItems) {
                    return false; // Break the loop
                }

                try {
                    const $repo = $(element);

                    // Extract repository name and owner
                    const fullNameLink = $repo.find('h2 a').first();
                    const fullNameText = fullNameLink.text().trim().replace(/\s+/g, '');
                    const repoUrl = 'https://github.com' + fullNameLink.attr('href');

                    // Split owner/repo
                    const [owner, repositoryName] = fullNameText.split('/');

                    if (!owner || !repositoryName) {
                        log.warning('Could not extract owner/repo name', { fullNameText });
                        return; // Continue to next repo
                    }

                    // Extract description
                    const description = $repo.find('p').first().text().trim() || '';

                    // Extract language
                    const languageSpan = $repo.find('span[itemprop="programmingLanguage"]');
                    const repoLanguage = languageSpan.text().trim() || 'Unknown';

                    // Extract stars count (total stars)
                    const starsLink = $repo.find('a[href*="/stargazers"]');
                    const starsText = starsLink.text().trim().replace(/,/g, '');
                    const stars = parseInt(starsText) || 0;

                    // Extract forks count
                    const forksLink = $repo.find('a[href*="/forks"]');
                    const forksText = forksLink.text().trim().replace(/,/g, '');
                    const forks = parseInt(forksText) || 0;

                    // Extract stars today/this period
                    const starsTodaySpan = $repo.find('span.d-inline-block.float-sm-right');
                    const starsTodayText = starsTodaySpan.text().trim();
                    const starsTodayMatch = starsTodayText.match(/[\d,]+/);
                    const starsToday = starsTodayMatch ? parseInt(starsTodayMatch[0].replace(/,/g, '')) : 0;

                    // Extract built by contributors
                    const builtBy: Array<{ username: string; profileUrl: string }> = [];
                    $repo.find('a[href*="/"]').each((_i, el) => {
                        const href = $(el).attr('href');
                        if (href && href.startsWith('/') && !href.includes('/stargazers') &&
                            !href.includes('/forks') && !href.includes('/trending') &&
                            !href.includes('login') && !href.includes('?') &&
                            href.split('/').length === 2) {
                            const username = href.replace('/', '');
                            if (username && username !== owner) {
                                builtBy.push({
                                    username,
                                    profileUrl: `https://github.com${href}`,
                                });
                            }
                        }
                    });

                    const repository: Repository = {
                        owner,
                        repositoryName,
                        fullName: `${owner}/${repositoryName}`,
                        url: repoUrl,
                        description,
                        language: repoLanguage,
                        stars,
                        forks,
                        starsToday,
                        builtBy: builtBy.slice(0, 5), // Limit to first 5 contributors
                        scrapedAt: new Date().toISOString(),
                    };

                    repositories.push(repository);
                    itemsScraped++;

                    log.info(`Scraped: ${repository.fullName}`, {
                        stars: repository.stars,
                        starsToday: repository.starsToday,
                        language: repository.language,
                    });

                    return; // Continue to next repo

                } catch (error) {
                    log.error('Error extracting repository data', { error, index });
                    return; // Continue to next repo
                }
            });

            // Push all repositories to the dataset
            if (repositories.length > 0) {
                await Actor.pushData(repositories);
                log.info(`Successfully scraped ${repositories.length} repositories`);
            } else {
                log.warning('No repositories found on the page');
            }
        },

        // Error handler for failed requests
        failedRequestHandler: async ({ request, log }) => {
            log.error(`Request failed: ${request.url}`);
        },
    });

    // Run the crawler
    await crawler.run([{ url: trendingUrl }]);

    log.info('Scraping completed successfully!', { totalItems: itemsScraped });

} catch (error) {
    log.error('Actor failed with error:', { error });
    throw error;
} finally {
    // Gracefully exit the Actor process
    await Actor.exit();
}
