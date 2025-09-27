function handleHTML(str) {
    function escapeHtml(str) {
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;')
    }

    str = str
        .replace(/(<code(?:.|\r?\n)*?>)(?:(?:((?:.|\r?\n)*?)(?:<!-- Code injected by (?:Five|live)-server -->(?:.|\r?\n)*?<script(?:[^>]|\r?\n)*?>(?:.|\r?\n)*?<\/script>(?:\s|\r?\n)*?(?=\S)))|(?:((?:.|\r?\n)*?)))((?:.|\r?\n)*?)(<\/code>)/g,
            (match, openTag, a, b, c, closeTag) =>
                openTag + escapeHtml(a ?? '') + escapeHtml(b ?? '') + escapeHtml(c ?? '') + closeTag
        )

    return str
}

if (typeof ServiceWorkerGlobalScope !== 'undefined' && self instanceof ServiceWorkerGlobalScope) {
    // This script is running within the context of a service worker
    self.addEventListener("install", (event) => {
        self.skipWaiting()
    })

    self.addEventListener('fetch', event => {
        event.respondWith(
            fetch(event.request)
                .then(response => {
                    if (event.request.url.endsWith('.html')) {
                        const modifiedResponse = response.text().then(text => {
                            const modifiedText = handleHTML(text)
                            return new Response(modifiedText, {
                                headers: response.headers,
                                status: response.status,
                                statusText: response.statusText
                            })
                        })
                        return modifiedResponse
                    } else {
                        return response
                    }
                })
                .catch(error => {
                    console.warn('Fetch error:', error)
                })
        )
    })
} else {
    // This script is not running within the context of a service worker
    exports.handleHTML = handleHTML
}