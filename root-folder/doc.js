/**
 * @typedef {{
    model: string
    created_at: Date
    response: string
    thinking?: string
    done: boolean
    done_reason: string
    context: number[]
    total_duration: number
    load_duration: number
    prompt_eval_count: number
    prompt_eval_duration: number
    eval_count: number
    eval_duration: number
    logprobs?: any[]
  }} GenerateResponse
*/
 
/**
 * @typedef {{
    numa: boolean
    num_ctx: number
    num_batch: number
    num_gpu: number
    main_gpu: number
    low_vram: boolean
    f16_kv: boolean
    logits_all: boolean
    vocab_only: boolean
    use_mmap: boolean
    use_mlock: boolean
    embedding_only: boolean
    num_thread: number
    // Runtime options
    num_keep: number
    seed: number
    num_predict: number
    top_k: number
    top_p: number
    tfs_z: number
    typical_p: number
    repeat_last_n: number
    temperature: number
    repeat_penalty: number
    presence_penalty: number
    frequency_penalty: number
    mirostat: number
    mirostat_tau: number
    mirostat_eta: number
    penalize_newline: boolean
    stop: string[]
  }} Options
*/
 
/**
 * @typedef {{
    model: string
    prompt: string
    suffix?: string
    system?: string
    template?: string
    context?: number[]
    stream?: boolean
    raw?: boolean
    format?: string | object
    images?: Uint8Array[] | string[]
    keep_alive?: string | number // a number (seconds) or a string with a duration unit suffix ("300ms", "1.5h", "2h45m", etc)
    think?: boolean | 'high' | 'medium' | 'low'
    logprobs?: boolean
    top_logprobs?: number
    options?: Partial<Options>
  }} GenerateRequest
*/

/** @type{(request: GenerateRequest)=>(Promise<GenerateResponse | AbortableAsyncIterator<GenerateResponse>>)} */
var ollamaGenerate = window.ollama.generate.bind(window.ollama)

const isDownloadWordStats = window.location.search.includes('download-word-stats')

const isPrint = window.location.search.includes('no-service-worker')

if (!('chrome' in window)) {
    const error = document.createElement('div')
    error.classList.add('error')
    error.innerHTML = 'FATAL ERROR <br> Only Chromium based browsers are supported!'
    error.style.position = 'fixed'
    error.style.top = '0'
    error.style.left = '0'
    error.style.width = '100vw'
    error.style.height = '100vh'
    error.style.display = 'flex'
    error.style.flexDirection = 'column'
    error.style.justifyContent = 'center'
    error.style.alignItems = 'center'
    error.style.zIndex = '9999'
    error.style.backgroundColor = '#400'
    error.style.color = '#f00'
    error.style.fontSize = '5em'
    error.style.textAlign = 'center'
    error.style.fontWeight = 'bold'
    error.style.fontFamily = 'Segoe UI'

    window.addEventListener('load', () => {
        document.body.innerHTML = ''
        document.body.append(error)
    })

    throw new Error('Chromium based browsers are not supported!')
}

if (window.sessionStorage.getItem('was-reloaded') === null) {
    console.log('first-load detected -> reloading to ensure service-worker is registered...')
    window.sessionStorage.setItem('was-reloaded', 'true')
    window.location.reload()
}

let doubleSidedView = false

const customHandlers = {
    beforeFinalPage: [],
    afterFinalPage: []
}

/**
 *
 * @param {()=>Promise<void>} callback must return a promise, if there is any async code contained, otherwise unreliable output
 * @param {boolean} doesAddPages if the callback will add, remove or shuffle pages, this must be set to true, otherwise false
 */
function addCustomHandler(callback = () => { }, doesAddPages = true) {
    if (doesAddPages)
        customHandlers.beforeFinalPage.push(callback)
    else
        customHandlers.afterFinalPage.push(callback)
}

/**
 * @typedef {'page' | 'defaults' | 'insert' | 'include' | 'table-of-contents' | 'header' | 'footer' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'} SpecialElements
 */

const validFinalBodyNodes = ['page', 'script', 'cite-def']
    .map(tag => tag.toUpperCase())

/**
 * @typedef {'page-number' | 'date-time'} InsertType
 */

/**
 * @typedef {Record<'error-type', HTMLElement[]>} MultiErrorType
 */

const docErrors = []

function highlight(elements, durationMs = 500) {
    elements.forEach(elem => elem.classList.add('highlight'))

    setTimeout(() => {
        elements.forEach(elem => elem.classList.remove('highlight'))
    }, durationMs)
}

function encapsulateElement(elem) {
    const container = document.createElement('div')
    container.style.width = 'fit-content'

    container.textContent = elem.outerHTML
    elem.replaceWith(container)

    return container
}

let docReady = false

window.addEventListener('load', async () => {
    try {
        if (window.location.search.includes('double-sided'))
            document.body.classList.add('book')

        const infoBox = document.getElementById('info-box')

        function addError(error, elements = []) {
            docErrors.push(error)

            console.warn(error)

            const errorELem = document.createElement('p')
            errorELem.classList.add('error')
            errorELem.textContent = error

            infoBox.append(errorELem)

            if (elements.length > 0) {
                const container = document.createElement('div')
                container.classList.add('highlight-container')
                elements.forEach((elem, index) => {
                    elem.classList.add('error')

                    if (index >= 10)
                        return // limit shown results to 10

                    const div = document.createElement('div')
                    div.textContent = index + 1

                    div.onclick = () => {
                        elem.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' })
                        highlight([elem, div])
                    }

                    container.append(div)
                })

                infoBox.append(container)
            }
        }

        function addSuccess(message) {
            console.info(message)

            const errorElem = document.createElement('p')
            errorElem.classList.add('success')
            errorElem.textContent = message

            infoBox.append(errorElem)
        }
        await handleIncludes()

        const invalidTitles = await handleTitle()
        if (invalidTitles !== null) {
            if (invalidTitles.length === 0)
                addError('Document has no <title>')
            else
                addError('Document has multiple <title> definitions', invalidTitles.map(encapsulateElement))
        }

        handleDefaults()

        const invalidCitations = handleCitations()
        if (Object.keys(invalidCitations).length > 0) {
            Object.entries(invalidCitations).forEach(([msg, cites]) => {
                if (cites.some(elem => elem.classList.contains('citation-definition')))
                    addError(msg, cites)
                else
                    addError(msg, cites.map(encapsulateElement))
            })
        }

        const overflowingCodeTags = handleCodeTags()
        if (overflowingCodeTags.length > 0)
            addError(`${overflowingCodeTags.length} code ${overflowingCodeTags.length > 1 ? 'tags are' : 'tag is'} overflowing!`, overflowingCodeTags)

        const invalidFigures = await handleFigures()
        if (Object.keys(invalidFigures).length > 0) {
            Object.entries(invalidFigures).forEach(([msg, inserts]) => addError(msg, inserts.map(encapsulateElement)))
        }

        const invalidMathTags = handleMathTags()
        if (invalidMathTags.notParsed.length > 0)
            invalidMathTags.notParsed.forEach(({ tag, error }) => {
                addError(error, [tag])
            })
        if (invalidMathTags.overflowing.length > 0)
            addError(`${invalidMathTags.overflowing.length} math ${invalidMathTags.overflowing.length > 1 ? 'tags are' : 'tag is'} overflowing!`, invalidMathTags.overflowing)

        handleTableOfContents()

        for (const handler of customHandlers.beforeFinalPage) {
            await handler()
        }

        //! handleLeftRightPageMandate must be the last called page-generating
        handleLeftRightPageMandate()

        for (const handler of customHandlers.afterFinalPage) {
            await handler()
        }

        const docInfo = handlePageInfo()

        //! no new pages generated after this point

        // Check if no pages exist
        if (document.querySelectorAll('page').length === 0)
            addError('Document has no pages defined!')

        // Check if pages within pages exist -> likely a <page> open-tag without matching </page> close-tag
        const nestedPages = Array.from(document.querySelectorAll('page page'))
        if (nestedPages.length > 0) {
            for (const page of nestedPages) {
                page.style.zoom = 0.25
                page.style.margin = '0 auto'
                page.style.filter = 'grayscale(1) brightness(0.5)'
            }
            const unclosedPages = Array.from(new Set(nestedPages.map(p => p.parentElement.closest('page'))))
            if (unclosedPages.length > 1)
                addError(`${unclosedPages.length} Pages are missing closing tags </page>!`, unclosedPages)
            else
                addError(`Page is missing a closing tag </page>!`, unclosedPages)
        }

        const docInfoDiv = document.createElement('div')
        docInfoDiv.style.fontFamily = 'Segoe UI'
        docInfoDiv.innerHTML = docInfo
        infoBox.prepend(docInfoDiv)

        const invalidInsertions = handleInsertions()
        if (Object.keys(invalidInsertions).length > 0) {
            Object.entries(invalidInsertions).forEach(([msg, inserts]) => addError(msg, inserts.map(encapsulateElement)))
        }

        const invalidRefs = handleRefTags()
        if (invalidRefs.notFound.length > 0) {
            addError(`${invalidRefs.notFound.length} ref-tag${invalidRefs.notFound.length === 1 ? '' : 's'} ${invalidRefs.notFound.length === 1 ? 'has' : 'have'} an unknown reference!`, invalidRefs.notFound)
        }
        if (invalidRefs.duplicate.length > 0) {
            for (const duplicate of invalidRefs.duplicate) {
                addError(`${duplicate.length} ref-tags have the same reference id "${duplicate[0].getAttribute('ref')}"!`, duplicate)
            }
        }

        handleRefLinkElements()
        // -- run checks after all elements have been handled --

        //TODO currently disabled, to be enabled for polishing, not yet for v1-prototype release
        // const tooShortParagraphs = checkForTooShortParagraphs()
        // if (tooShortParagraphs.length > 0) {
        //     addError(`${tooShortParagraphs.length} paragraph${tooShortParagraphs.length === 1 ? '' : 's'} ${tooShortParagraphs.length === 1 ? 'has' : 'have'} content that is shorter than 3 lines! This is not considered to be a standalone paragraph!`, tooShortParagraphs)
        // }

        //TODO add text-format checking
        // give error, if some text contains ',' without a space after, or with a space before, though no-space after allowed if it's a number.
        // also give error if some text contains '.' without a space after, or with a space before, though no-space after allowed if it's a number.
        // perform same check for '!' and '?' and general brackets and quotes. ('', "", [], {}, <>, (), etc.)
        // These checks are to be performed on p-tags, likely not on any other tags. (except maybe figcaption and h1-6)

        const leftRightPageMandateViolations = checkForLeftRightPagePositionChecks()
        if (leftRightPageMandateViolations.left.length > 0) {
            addError(`${leftRightPageMandateViolations.left.length} page${leftRightPageMandateViolations.left.length === 1 ? '' : 's'} must be on the left-hand-side of a double-sided open book (even page-number) but aren't!`, leftRightPageMandateViolations.left)
        }
        if (leftRightPageMandateViolations.right.length > 0) {
            addError(`${leftRightPageMandateViolations.right.length} page${leftRightPageMandateViolations.right.length === 1 ? '' : 's'} must be on the right-hand-side of a double-sided open book (odd page-number) but aren't!`, leftRightPageMandateViolations.right)
        }

        const overflowingPages = checkForVerticalPageOverflows()
        if (overflowingPages.length > 0) {
            addError(`${overflowingPages.length} page${overflowingPages.length === 1 ? '' : 's'} ${overflowingPages.length === 1 ? 'has' : 'have'} overflowing content!`, overflowingPages)
        }

        const overflowingHeadings = checkForTableOfContentsHeadingOverflow()
        if (overflowingHeadings.length > 0) {
            addError(`${overflowingHeadings.length} heading${overflowingHeadings.length === 1 ? '' : 's'} ${overflowingHeadings.length === 1 ? 'is' : 'are'} too long to fit!`, overflowingHeadings)
        }

        const invalidNodes = checkForInvalidNodesInBody()
        if (invalidNodes.length > 0) {
            const containers = invalidNodes.map(node => {
                const div = document.createElement('div')

                if (node.nodeType === 1)
                    div.innerHTML = node.outerHTML
                else
                    div.textContent = node.textContent

                div.style.background = '#f40'
                div.classList.add('error')

                node?.replaceWith(div)

                return div
            })

            addError(`${invalidNodes.length} invalid node${invalidNodes.length === 1 ? '' : 's'} outside of <page> elements ${invalidNodes.length === 1 ? 'was' : 'were'} found!`, containers)
        }

        if (docErrors.length > 0) {
            window.dispatchEvent(new CustomEvent('doc-error', { detail: docErrors }))
        }
        else {
            addSuccess(`Document passes all checks!`)
        }

        docReady = true
        window.dispatchEvent(new CustomEvent('doc-ready'))

    } catch (error) {
        console.error(error)

        addError(error.message)

        window.dispatchEvent(new CustomEvent('doc-error', { detail: [error.message] }))

        return
    }
})

/**
 *
 * @param  {...string} paths relative paths, first one may be absolute (meaning, start with '/')
 * @returns {string}
 */
function joinPath(...paths) {
    return paths.reduce((path, next) => {
        if (next.startsWith('/') && path !== '')
            throw new Error('joinPath() only allows first path to be absolute, all others must be relative!')

        if (next.startsWith('./'))
            next = next.slice(2)

        if (path.endsWith('/'))
            path = path.slice(0, -1)

        const numOfBacks = next.split('../').length - 1

        if (numOfBacks > path.split('/').length)
            throw new Error('joinPath() number of "../" exceed root path directory!')

        if (path === '')
            return next

        return path.split('/').slice(0, -numOfBacks || undefined).join('/') + '/' + next.replace(/(\.\.\/)+/, '')
    })
}

async function handleIncludes(includes = document.querySelectorAll('include'), rootPath = '', history = [window.location.pathname]) {
    for (const include of includes) {
        let src = include.getAttribute('src')
        if (src === null)
            throw new Error('Include tag has no src attribute!')

        if (!src.startsWith('/') || rootPath === '')
            src = joinPath(rootPath, src)

        if (history.includes(src)) {
            throw new Error('Circular dependency detected: ' + history.join(' -> ') + ' -> ' + src + ' -> ...')
        }

        const res = new DOMParser().parseFromString(await fetch(src).then(res => res.text()), 'text/html')

        res.querySelectorAll('page').forEach(page => page.setAttribute('origin', src))

        const newHistory = [...history, src]
        if (src.split('/').length > 1)
            src = joinPath(src, '../') // remove the filename from path

        // handle relative paths for elements such as <figure src="...">
        res.querySelectorAll('*:not(include)[src]').forEach(elem => {
            const elemSrc = elem.getAttribute('src')
            if (elemSrc.includes('://'))
                return

            if (elemSrc.startsWith('/'))
                elem.setAttribute('src', elemSrc.slice(1))
            else
                elem.setAttribute('src', joinPath(src, elemSrc))
        })

        const includes = res.querySelectorAll('include')
        if (includes.length > 0) {
            await handleIncludes(includes, src, newHistory)
        }

        // must be done this way, otherwise scripts won't execute
        include.after(...Array.from(res.querySelectorAll('script')).map(tag => {
            const script = document.createElement('script')
            script.text = tag.text
            return script
        }))
        include.replaceWith(...res.head.childNodes, ...res.body.childNodes)
    }
}

function handlePageInfo() {
    function getOrigin(page) {
        return (page.classList.contains('table-of-contents') ?
            ' (table of contents)' :
            (page.classList.contains('figure-list') ?
                ' (figure list)' :
                (page.classList.contains('citations-list') ?
                    ' (citations list)' :
                    (
                        '/' + (page.getAttribute('origin') ?? 'doc.html')
                    )
                )
            )
        )
    }

    /**
     *
     * @param {HTMLElement} container
     * @param {string} html
     */
    function insertInfo(container, html) {
        const fileDiv = document.createElement('div')
        fileDiv.classList.add('page-info', 'hide-on-export')
        fileDiv.innerHTML = html
        container.prepend(fileDiv)
    }

    /**
     *
     * @param {(number|string) | (number|string)[]} a
     * @param {(number|string) | (number|string)[]} b
     * @returns {number}
     */
    function sum(a, b) {
        let res = 0

        if (Array.isArray(a)) {
            if (a.length > 0)
                res += a.reduce(sum, 0)
        }
        else
            res += a ?? 0

        if (Array.isArray(b)) {
            if (b.length > 0)
                res += b.reduce(sum, 0)
        }
        else
            res += b ?? 0

        return res
    }

    const totalPages = {}
    const pageIndex = {}

    const words = {}

    const wordStats = {}

    const pages = document.querySelectorAll('page')
    pages.forEach((page, pageIndex) => {
        const origin = getOrigin(page)
        totalPages[origin] ??= 0
        totalPages[origin]++

        words[origin] ??= []
        words[origin][pageIndex] ??= []

        page.querySelectorAll('p').forEach((p, i) => {
            const matches = p.textContent.match(/[a-zÀ-úÄÖÜ][a-zÀ-úÄÖÜ0-9\-_]+/gi)
            const count = matches?.length ?? 0

            if (isDownloadWordStats) {
                matches?.forEach(word => {
                    const lower = word.toLocaleLowerCase()
                    wordStats[lower] ??= 0
                    wordStats[lower]++
                })
            }

            words[origin][pageIndex][i] ??= 0
            words[origin][pageIndex][i] += count

            insertInfo(p, `${count} words`)

            //TODO create statistics about word usage frequency. Could be easily done.
            //TODO among the last used words will likely be a lot of typos, thus a practical feature too
        })
    })

    if (isDownloadWordStats) {
        const entries = Object.entries(wordStats)
            .sort((a, b) => (b[1] - a[1]) || (a[0].length - b[0].length) || a[0].localeCompare(b[0]))

        entries.unshift(
            ['Word', 'Occurrences'],
            ['Total words:', entries.reduce((s, c) => s + c[1], 0)],
            ['Total unique:', entries.length],
            ['', ''])

        const wordStatsStr = '\ufeff' + entries.map(x => x.join(';')).join('\n')
        const blob = new Blob([wordStatsStr], { type: 'text/csv;charset=UTF8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'word-stats.csv'
        a.click()
        setTimeout(() => {
            window.close()
        }, 5000)
        throw new Error('Downloaded word statistics successfully!')
    }

    pages.forEach((page, index) => {
        const origin = getOrigin(page)

        pageIndex[origin] ??= 0
        pageIndex[origin]++

        insertInfo(page, `${origin}<br>Page ${pageIndex[origin]} of ${totalPages[origin]}<br>${sum(words[origin][index])} of ${sum(words[origin])} words`)
    })

    return `Document has <b>${pages.length}</b> pages and <b>${sum(Object.values(words))}</b> words.`
}

async function handleTitle() {
    const titles = Array.from(document.querySelectorAll('title')).filter(t => t.parentNode.tagName !== 'CITE-DEF')

    if (titles.length === 1) {
        const text = titles[0].innerText
        document.head.appendChild(titles[0])
        await new Promise((resolve) => {
            setTimeout(() => {
                document.title = text
                resolve()
            })
        })

        return null
    }
    else {
        setTimeout(() => document.title = 'INVALID TITLE')
        return titles
    }
}

const defaults = {
    header: null,
    footer: null,
    figcaption: '',
    h1side: null, // can be 'left' or 'right' or null ('')
}

function handleDefaults() {
    const defaultsElem = document.querySelector('defaults')

    defaults.figcaption = defaultsElem?.querySelector('figcaption')?.textContent ?? 'Figure #: $'
    if (defaultsElem?.querySelector('h1')) {
        const h1 = defaultsElem?.querySelector('h1').textContent

        if (h1 === '') {
            defaults.h1side = null
        }
        else if (h1 === 'left' || h1 === 'right')
            defaults.h1side = h1
    }

    let header = defaultsElem?.querySelector('header') ?? null
    if (defaultsElem === null) {
        header = document.createElement('header')
        header.innerHTML = '<span class="page-topic">\n\t<insert topic-level-1 />\n</span>\n<hr></hr>'
    }
    defaults.header = header

    let footer = defaultsElem?.querySelector('footer') ?? null
    if (defaultsElem === null) {
        footer = document.createElement('footer')
        footer.innerHTML = '<hr>\n<span class="page-number">\n\tPage\n<insert page-number />\n</span>'
    }
    defaults.footer = footer

    if (header || footer) {
        const pages = document.querySelectorAll('page')

        pages.forEach((page, index) => {
            const hasHeader = page.querySelector('header') !== null
            const hasFooter = page.querySelector('footer') !== null

            if (!hasHeader && header !== null) {
                page.prepend(header.cloneNode(true))
            }

            if (!hasFooter && footer !== null) {
                page.append(footer.cloneNode(true))
            }
        })
    }

    defaultsElem?.remove()
}

/**
 * @param {HTMLElement} citeDef
 * @returns {
 *      string |
 *      ({
 *          elem: HTMLElement,
 *          id: string,
 *      } &
 *      (
 *         {
 *           type: 'book',
 *           initials: string,
 *           last-name: string,
 *           title: string,
 *           city: string,
 *           country: string,
 *           publisher: string,
 *           year: string
 *        } |
 *        {
 *           type: 'journal',
 *           initials: string,
 *           last-name: string,
 *           title: string,
 *           journal: string,
 *           volume: string,
 *           number: string,
 *           pages: string,
 *           month: string,
 *           year: string,
 *           doi: string
 *        } |
 *        {
 *           type: 'website',
 *           name: string,
 *           url: string,
 *           access-day: string,
 *           access-month: string,
 *           access-year: string
 *        }
 *      )
 * )
 * } values object or string error message
 */
function checkCiteDef(citeDef) {
    const types = ['book', 'journal', 'website', 'datasheet', 'manual'].filter(type => citeDef.hasAttribute(type))
    if (types.length === 0)
        return 'Cite-Def has no type defined!'
    if (types.length > 1)
        return `Cite-Def has multiple type definitions: ${types.join(', ')}!`

    const type = types[0]

    const required = ['id']

    if (type === 'book')
        required.push(
            'initials',
            'last-name',
            'title',
            'city',
            'country',
            'publisher',
            'year'
        )
    else if (type === 'journal')
        required.push(
            'initials',
            'last-name',
            'title',
            'journal',
            'volume',
            'number',
            'pages',
            'month',
            'year',
            'doi'
        )
    else if (type === 'website')
        required.push(
            'name',
            'url',
            'access-day',
            'access-month',
            'access-year'
        )
    else if (type === 'datasheet')
        required.push(
            'company',
            'title',
            'edition',
            'month',
            'year'
        )
    else if (type === 'manual')
        required.push(
            'initials',
            'last-name',
            'title',
            'edition',
            'company',
            'month',
            'year'
        )

    const tags = Array.from(citeDef.children)

    const missing = required.filter(name => !tags.some(tag => tag.tagName.toLowerCase() === name && tag.textContent.trim() !== ''))

    const values = Object.fromEntries(tags.map(tag => [tag.tagName.toLowerCase(), tag.textContent.trim()]))
    Object.assign(values, { type, elem: citeDef })

    if (missing.length > 0)
        return `Cite-Def of type "${type}" is missing or has empty required tags: ${missing.join(', ')}!`

    if (type === 'book') {
        if (/[^\d]/.test(values.year))
            return `Cite-Def of type "${type}" has non-numeric value for property "year"!`
        else
            values.year = parseInt(values.year)
    }
    else if (type === 'journal') {
        if (/[^\d]/.test(values.month) || parseInt(values.month) < 1 || parseInt(values.month) > 12)
            return `Cite-Def of type "${type}" has a non-numeric or <1 or >12 value for property "month"!`
        else
            values.month = parseInt(values.month)

        if (/[^\d]/.test(values.year))
            return `Cite-Def of type "${type}" has non-numeric value for property "year"!`
        else
            values.year = parseInt(values.year)
    }
    else if (type === 'website') {
        if (/[^\d]/.test(values['access-day']))
            return `Cite-Def of type "${type}" has non-numeric value for property "access-day"!`
        else
            values['access-day'] = parseInt(values['access-day'])

        if (/[^\d]/.test(values['access-month']) || parseInt(values['access-month']) < 1 || parseInt(values['access-month']) > 12)
            return `Cite-Def of type "${type}" has a non-numeric or <1 or >12 value for property "access-month"!`
        else
            values['access-month'] = parseInt(values['access-month'])

        if (/[^\d]/.test(values['access-year']))
            return `Cite-Def of type "${type}" has non-numeric value for property "access-year"!`
        else
            values['access-year'] = parseInt(values['access-year'])
    }
    else if (type === 'datasheet') {
        if (/[^\d]/.test(values.month) || parseInt(values.month) < 1 || parseInt(values.month) > 12)
            return `Cite-Def of type "${type}" has a non-numeric or <1 or >12 value for property "month"!`
        else
            values.year = parseInt(values.year)

        if (/[^\d]/.test(values.year))
            return `Cite-Def of type "${type}" has non-numeric value for property "year"!`
        else
            values.year = parseInt(values.year)
    }
    else if (type === 'manual') {
        if (/[^\d]/.test(values.month) || parseInt(values.month) < 1 || parseInt(values.month) > 12)
            return `Cite-Def of type "${type}" has a non-numeric or <1 or >12 value for property "month"!`
        else
            values.month = parseInt(values.month)

        if (/[^\d]/.test(values.year))
            return `Cite-Def of type "${type}" has non-numeric value for property "year"!`
        else
            values.year = parseInt(values.year)
    }

    return values
}

/**
 * @returns {MultiErrorType}
 */
function handleCitations() {
    const citationsList = document.querySelectorAll('citations-list')

    if (citationsList.length > 1) {
        return {
            'Only one citations-list tag is allowed!': [citationsList]
        }
    }

    const citations = document.querySelectorAll('cite')

    if (citations.length === 0) {
        if (citationsList.length === 1)
            citationsList[0].remove()

        return []
    }

    const defTags = Array.from(document.querySelectorAll('cite-def'))

    if (citationsList.length === 0 && (citations.length > 0 || defTags.length > 0))
        return {
            'No citations-list tag found!': []
        }

    const definitions = {}

    /** @type {MultiErrorType} */
    const errors = []

    const defTexts = defTags
        .map(defTag => {
            const res = checkCiteDef(defTag)
            if (typeof res === 'string') {
                // error
                errors[res] ??= []
                errors[res].push(defTag)
                return null
            }

            if (res.id in definitions) {
                const msg = `Cite-Def with id "${res.id}" is defined multiple times!`
                errors[msg] ??= [definitions[res.id].elem]
                errors[msg].push(defTag)
                return null
            }

            definitions[res.id] = res

            if (res.type === 'book') {
                // Author initials. Last name, Book Title, City (and state if in US), Country: Publisher, Year.
                return [res.id, `${res['initials'].endsWith('.') ? res['initials'] : (res['initials'] + '.')} ${res['last-name']}, ${res['title']}, ${res['city']}, ${res['country']}: ${res['publisher']}, ${res['year']}.`]
            }
            else if (res.type === 'journal') {
                // Author initials. Last name, “Article title”, Journal Name, vol. Volume, no. Number, pp. Page range, Month Year, DOI.
                return [res.id, `${res['initials'].endsWith('.') ? res['initials'] : (res['initials'] + '.')} ${res['last-name']}, “${res['title']},” ${res['journal']}, vol. ${res['volume']}, no. ${res['number']}, pp. ${res['pages']}, ${monthToShortName[res['month'] - 1]}. ${res['year']}, ${res['doi']}.`]
            }
            else if (res.type === 'website') {
                // Website Name. URL (accessed Month Day, Year).
                return [res.id, `${res['name']}. <a href="${res['url']}">${res['url']}</a> (zugegriffen am ${res['access-day']}.${res['access-month']}.${res['access-year']}).`]
            }
            else if (res.type === 'datasheet') {
                // Company Name. “Title of datasheet”, Edition, Month Year.
                return [res.id, `${res['company']}. “${res['title']}”, ${res['edition']} ${monthToLongName[res['month'] - 1]} ${res['year']}.`]
            }
            else if (res.type === 'manual') {
                // Author initials. Last name. “Title of manual”, Edition, Company or Institution, Month Year.
                return [res.id, `${res['initials'].endsWith('.') ? res['initials'] : (res['initials'] + '.')} ${res['last-name']}, “${res['title']}”, ${res['edition']}, ${res['company']}, ${monthToLongName[res['month'] - 1]} ${res['year']}.`]
            }
        })
        .filter(Boolean)

    const defOrder = []

    const unusedDefs = new Set(defTexts.map(([id]) => id))

    citations.forEach(cite => {
        const def = definitions[cite.textContent.trim()]
        if (def === undefined) {
            if (Array.from(document.querySelectorAll('cite-def>id')).some(id => id.textContent.trim() === cite.textContent.trim()))
                return // do not error <cite>, because <cite-def> has an error, while <cite> is correct

            const msg = `Citation has no definition (cite-def)!`
            errors[msg] ??= []
            errors[msg].push(cite)
            return
        }

        if (!defOrder.some(([id]) => id === def.id))
            defOrder.push(defTexts.find(([id]) => id === def.id))

        unusedDefs.delete(def.id)

        const defNum = defOrder.findIndex(([id]) => id === def.id) + 1

        cite.title = defOrder[defNum - 1][1].replace(/<a href=".*?">(.*?)<\/a>/, '$1')

        if (def.type === 'book') {
            if (!cite.hasAttribute('page') || cite.getAttribute('page').trim() === '' || /[^\d]/.test(cite.getAttribute('page'))) {
                const msg = `Citation of type "${def.type}" has no page attribute!`
                errors[msg] ??= []
                errors[msg].push(cite)
                return
            }

            cite.textContent = `[${defNum}, p. ${cite.getAttribute('page').trim()}]`
        }
        else if (def.type === 'website') {
            cite.textContent = `[${defNum}]`
        }
        else if (def.type === 'datasheet' || def.type === 'manual' || def.type === 'journal') {
            if (cite.hasAttribute('page') && cite.getAttribute('page').trim() !== '' && !/[^\d]/.test(cite.getAttribute('page'))) {
                cite.textContent = `[${defNum}, p. ${cite.getAttribute('page').trim()}]`
            }
            else {
                cite.textContent = `[${defNum}]`
            }
        }
    })

    if (citationsList.length > 0) {
        citationsList[0].classList.add('citations-list')

        const msg = `${unusedDefs.size} citation definition${unusedDefs.size === 1 ? ' was' : 's were'} not used in any citation!`

        let isFirst = true
        let targetWidth = 0

        replaceWithMultiPage(citationsList[0], defOrder.map(([id, text], index) => {
            const elem = document.createElement('div')
            elem.classList.add('citation-definition')
            elem.innerHTML = `<span>[${index + 1}]</span><span>${text}</span>`

            if (unusedDefs.size > 0 && unusedDefs.has(id)) {
                errors[msg] ??= []
                errors[msg].push(elem)
            }

            return elem
        }), (elem, overflown) => {
            if (isFirst) {
                isFirst = false
                elem.firstElementChild.textContent = `[${defOrder.length}]`
                targetWidth = elem.firstElementChild.getBoundingClientRect().width
                elem.firstElementChild.textContent = `[1]`
            }

            if (overflown)
                elem.firstElementChild.style.paddingRight = 0

            elem.firstElementChild.style.paddingRight = `${targetWidth - elem.firstElementChild.getBoundingClientRect().width}px`

            if ((elem.getBoundingClientRect().right - elem.lastElementChild.getBoundingClientRect().right) < -0.1)
                elem.lastElementChild.style.wordBreak = 'break-all'
        })
    }

    return errors
}

/**
 * @returns {HTMLElement[]} overflowing code tags -> meaning they have scroll bars
 */
function handleCodeTags() {
    const tags = Array.from(document.querySelectorAll('code'))

    tags.forEach(code => {
        let str = code.textContent

        let minIndent = null

        let firstContentLine = -1
        let lastContentLine = -1

        const split = str.split('\n')
        split.forEach((line, index) => {
            if (line.trim() === '')
                return

            if (firstContentLine === -1)
                firstContentLine = index

            lastContentLine = index

            const indent = line.match(/^\s*/)[0].length

            if (minIndent === null || indent < minIndent)
                minIndent = indent
        })

        str = split
            .map(str => str.length > minIndent ? str.slice(minIndent) : str)
            .filter((x, i) => {
                if (i < firstContentLine || i > lastContentLine)
                    return x.trim() !== ''

                return true
            }).join('\n')

        code.textContent = str

        if (code.parentElement.tagName !== 'PRE') {
            const pre = document.createElement('pre')
            code.replaceWith(pre)
            pre.append(code)
        }
    })

    // handle code highlighting - externally included library
    hljs.highlightAll()

    tags.forEach(code => {
        const langTag = document.createElement('div')
        langTag.classList.add('language')
        langTag.textContent = (code.className.split(' ').find(c => c.startsWith('language-'))?.slice(9))
            .replace('undefined', 'plaintext')
            .replace('xml', 'html')
            .replace('cpp', 'c++')
        code.prepend(langTag)
    })

    return tags.filter(code => (code.offsetWidth !== code.scrollWidth || code.offsetHeight !== code.scrollHeight))
}

const monthToShortName = [
    'Jan',
    'Feb',
    'Mär',
    'Apr',
    'Mai',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Okt',
    'Nov',
    'Dez'
]

const monthToLongName = [
    'Jänner',
    'Februar',
    'März',
    'April',
    'Mai',
    'Juni',
    'July',
    'August',
    'September',
    'Oktober',
    'November',
    'Dezember'
]

/**
 * @returns {MultiErrorType}
 */
function handleInsertions() {
    const errors = {}

    const insertions = document.querySelectorAll('insert')

    insertions.forEach(insert => {
        /** @type {InsertType} */
        const type = insert.getAttributeNames()[0]

        if (type === 'page-number') {
            try {
                insert.replaceWith(getPageNumber(insert))
            } catch (error) {
                /** @type {string} */
                let msg = error?.message ?? error
                if (msg.startsWith('ERR001:'))
                    msg = `Insertion of page numbers cannot occur before the table-of-contents, figure-lists and citations-lists have been rendered!`
                else if (msg.startsWith('ERR002:'))
                    msg = `Insertion of page numbers is only allowed in a page!`

                errors[msg] ??= []
                errors[msg].push(insert)
            }
        }
        else if (/^topic-level-[1-6]$/.test(type)) {
            try {
                const level = type.match(/\d/)[0]

                const pages = Array.from(document.querySelectorAll('page'))
                pages.splice(pages.indexOf(insert.closest('page')) + 1)
                pages.reverse()

                let topic = null
                pages.some((page, i) => topic = Array.from(page.querySelectorAll(`h${level}`)).at(i === 0 ? 0 : -1)?.innerHTML ?? null)

                if (topic === null)
                    throw new Error('No topic found in any of the previous pages!')

                insert.outerHTML = topic
            } catch (error) {
                /** @type {string} */
                let msg = error?.message ?? error

                errors[msg] ??= []
                errors[msg].push(insert)
            }
        }
        else if (type === 'date-time') {
            const format = insert.textContent || 'hh:mm DD.MM.YYYY'

            const time = new Date()

            insert.replaceWith(
                format
                    .replace('hh', time.getHours().toString().padStart(2, '0'))
                    .replace('mm', time.getMinutes().toString().padStart(2, '0'))
                    .replace('ss', time.getSeconds().toString().padStart(2, '0'))
                    .replace('DD', time.getDate().toString().padStart(2, '0'))
                    .replace('MMM', monthToShortName[time.getMonth()])
                    .replace('MM', (time.getMonth() + 1).toString().padStart(2, '0'))
                    .replace('YYYY', time.getFullYear().toString().padStart(2, '0'))
                    .replace('YY', (time.getFullYear() % 100).toString().padStart(2, '0'))
            )
        }
        else {
            const msg = `Specified insert type is invalid!`
            errors[msg] ??= []
            errors[msg].push(insert)
        }
    })

    return errors
}

/**
 *
 * @returns {{
 * notFound: HTMLElement[],
 * duplicate: HTMLElement[][]
 * }} Ref-Tags, whose references couldn't be found
 */
function handleRefTags() {
    const duplicate = []
    const refElements = {}
    /** @type {HTMLElement[]} */
    const refs = Array.from(document.querySelectorAll('*[ref]'))
    refs.forEach(ref => {
        const id = ref.getAttribute('ref')
        if (refElements[id]) {
            refElements[id].push(ref)
        }
        else {
            refElements[id] = [ref]
        }

        if (ref.title === '') {
            ref.title = `ref="${id}" right-click to copy`
            ref.addEventListener('contextmenu', e => {
                e.preventDefault()
                navigator.clipboard.writeText(`<ref>${id}</ref>`)

                return false
            })
        }
    })

    duplicate.push(...Object.values(refElements).filter(refs => refs.length > 1))

    const notFound = []
    document.querySelectorAll('ref').forEach(ref => {
        const target = document.querySelector(`*[ref="${ref.textContent}"]`)
        if (target === null)
            return notFound.push(ref)

        // uses fig-caption text instead of image
        if (target.tagName === 'FIGURE') {
            const template = defaults.figcaption
            const num = template.indexOf('#')
            const str = template.indexOf('$')

            ref.title = target.textContent

            if (num !== -1) {
                if (num < str)
                    ref.textContent = template.slice(0, num) + target.querySelector('.counter').textContent
                else
                    ref.textContent = target.querySelector('.counter').textContent + template.slice(num + 1)
            }
        }
        else if (/h[1-6]/i.test(target.tagName) && target.querySelector('span') !== null) {
            ref.innerHTML = target.innerHTML
        }
        // prefixes page-number to ref-tag, if referenced element is not a numerated heading or figure caption
        else {
            ref.textContent = `S.${getPageNumber(target)} ` + target.textContent
        }

        encapsulateAsLink(ref, target)
    })

    return {
        notFound,
        duplicate
    }
}

/**
 *
 * @returns {HTMLElement} returns a page with an empty header and footer and a class="empty", hiding the header and footer
 */
function createEmptyPage() {
    const page = createPage(document.createElement('header'), document.createElement('footer'))
    page.classList.add('empty')

    return page
}

/**
 *
 * @param  {...HTMLElement} elements
 * @returns
 */
function createPage(...elements) {
    const page = document.createElement('page')

    if (elements.findIndex(e => e.tagName === 'HEADER') === -1)
        elements.unshift(defaults.header?.cloneNode(true) ?? document.createElement('header'))

    if (elements.findIndex(e => e.tagName === 'FOOTER') === -1)
        elements.push(defaults.footer?.cloneNode(true) ?? document.createElement('footer'))

    page.append(...elements)

    return page
}

/**
 *
 * @param  {HTMLElement} configElemToReplace can contain same things as <table-of-contents>, being <header> and <footer> to be used on the multi-pages
 * @param  {HTMLElement[]} elements
 * @param  {(element: HTMLElement, overflown: boolean)=>void} perElementHandler called for each element, just after it was inserted. It DOES get called twice on the same element, if that element gets overflown to a new page! In that case, 'overflown' arg is true
 * @returns {HTMLElement[]} pages that were inserted, no need to do anything with them, they are already in the document
 */
function replaceWithMultiPage(configElemToReplace, elements, perElementHandler = null) {
    if (elements.findIndex(e => e.tagName === 'HEADER') === -1)
        elements.unshift(configElemToReplace.querySelector('header')?.cloneNode(true) ?? defaults.header?.cloneNode(true) ?? document.createElement('header'))

    if (elements.findIndex(e => e.tagName === 'FOOTER') === -1)
        elements.push(configElemToReplace.querySelector('footer')?.cloneNode(true) ?? defaults.footer?.cloneNode(true) ?? document.createElement('footer'))

    const pages = []

    const header = elements.splice(elements.findIndex(e => e.tagName === 'HEADER'), 1)[0]
    const footer = elements.splice(elements.findIndex(e => e.tagName === 'FOOTER'), 1)[0]

    const testElem = document.createElement('div')
    testElem.style.height = '100%'

    /** @type {boolean} */
    let newPage = true
    /** @type {HTMLElement} */
    let pageFooter = null
    /** @type {number} */
    let footerTop = null

    elements.forEach(function handleElement(elem) {
        if (newPage) {
            pages.push(createPage(header.cloneNode(true), testElem, footer.cloneNode(true)))

            if (pages.length === 1)
                configElemToReplace.replaceWith(pages[0])
            else
                pages[pages.length - 2].after(pages[pages.length - 1])

            for (let i = 0; i < configElemToReplace.attributes.length; i++) {
                const attr = configElemToReplace.attributes.item(i)
                pages[pages.length - 1].setAttribute(attr.name, configElemToReplace.getAttribute(attr.name))
            }
            pages[pages.length - 1].classList.add('multi-page')

            pageFooter = pages[pages.length - 1].querySelector('footer')
            footerTop = pageFooter.offsetTop
            testElem.remove()
        }

        pageFooter.before(elem)

        if (perElementHandler)
            perElementHandler(elem, newPage && pages.length > 1)

        if (footerTop !== pageFooter.offsetTop) {
            if (newPage)
                throw new Error('Multi-Page was unable to render because a single element is too large to fit on one page!')

            newPage = true
            return handleElement(elem) // a hack to redo current for-each loop iteration of same item, then continue as usual
        }

        newPage = false
    })

    return pages
}

/**
 *
 * @param {HTMLElement} element An element that is a child of a page
 * @returns {number | null} The number of the page the given element is located on
 */
function getPageNumber(element) {
    if (document.querySelector('table-of-contents') !== null || document.querySelector('figure-list') !== null || document.querySelector('citations-list') !== null)
        throw new Error('ERR001: getPageNumber() can only be called after all table-of-contents, figure-lists and citations-lists were handled!')

    const pages = Array.from(document.querySelectorAll('page'))

    const page = element.closest('page')

    if (page === null) {
        console.error(element)
        console.log(element)
        console.log(element?.firstElementChild)
        console.log(element?.parentElement)
        console.log(element?.parentElement?.parentElement)
        console.log(element?.parentElement?.parentElement?.parentElement)
        console.log(element?.parentElement?.parentElement?.parentElement?.parentElement)
        console.log(element?.parentElement?.parentElement?.parentElement?.parentElement?.parentElement)
        throw new Error('ERR002: element provided to getPageNumber() is not a child of a page!')
    }

    return pages.indexOf(page) + 1
}

/**
 * @returns {Promise<MultiErrorType>}
 */
async function handleFigures() {
    const errors = {}

    /**
     *
     * @param {string} msg
     * @param {HTMLElement} elem
     */
    function addError(msg, elem) {
        errors[msg] ??= []
        errors[msg].push(elem)
    }

    const figures = Array.from(document.querySelectorAll('figure'))

    /** @type {HTMLElement[]} */
    const captions = await Promise.all(figures.map(async (figure, index) => {
        try {
            const src = figure.getAttribute('src')
            if (src === null)
                throw new Error(`Figure has no src attribute!`)

            const res = await fetch(src)

            if (!res.ok)
                throw new Error(`Failed to load figure source!`)

            const caption = document.createElement('figcaption')
            caption.innerHTML = defaults.figcaption
                .replace('#', `<span class="counter">${index + 1}</span>`)
                .replace('$', `<span class="caption">${figure.textContent}</span>`)
            figure.textContent = ''
            figure.append(caption)

            const blob = await res.blob()
            const url = URL.createObjectURL(blob)

            const listCaption = caption.cloneNode(true)

            const img = document.createElement('img')
            return await new Promise((resolve, reject) => {
                img.onload = () => resolve(encapsulateAsLink(listCaption, img, true))
                img.onerror = () => reject(new Error(`Figure source image failed to display!`))
                img.src = url
                figure.prepend(img)
            })
        } catch (error) {
            console.error(error)
            addError(error.message, figure)
        }
    }))

    const lists = document.querySelectorAll('figure-list')
    if (lists.length > 1) {
        lists.forEach(list => {
            addError('Only one figure-list is allowed!', list)
        })
    }
    else if (lists.length === 1) {
        lists[0].classList.add('figure-list')

        const figCaps = document.querySelectorAll('figure figcaption')

        replaceWithMultiPage(lists[0], captions.map((cap, index) => {
            if (!cap)
                return
            const span = document.createElement('span')
            span.append(refPageNumber(figCaps[index]))
            cap.append(span)
            return cap
        }).filter(Boolean))

        figCaps.forEach((caption, index) => {
            if (!captions[index])
                return

            encapsulateAsLink(caption, captions[index], true)
        })
    }

    return errors
}

/**
 * @returns {{
 * notParsed: HTMLElement[],
 * overflowing: HTMLElement[]
 * }} Math-Tags, whose content couldn't be parsed
 */
function handleMathTags() {
    const notParsed = []
    document.querySelectorAll('math').forEach(math => {
        try {
            // katex.render(math.textContent, math, { throwOnError: true })
            const res = katex.renderToString(math.textContent, { throwOnError: true })
            math.outerHTML = res
        } catch (error) {
            const span = document.createElement('span')
            span.innerText = math.textContent + '\n\n' + error.message
            math.replaceWith(span)
            console.warn(error)
            notParsed.push({
                tag: span,
                error
            })
        }
    })

    return {
        notParsed,
        overflowing: Array.from(document.querySelectorAll('span.katex')).filter(math => {
            const spans = Array.from(math.children)
            return spans.some(span => span.offsetWidth > math.offsetWidth || span.offsetHeight > math.offsetHeight)
        })
    }
}

/**
 * @returns {string}
 */
const idGenerator = (function* () {
    let id = 0
    while (true)
        yield `pdf-unique-id-${id++}`
})()

/**
 * @returns {string}
 */
function generateId() {
    return idGenerator.next().value
}

/**
 *
 * @param {HTMLElement} elem
 * @param {HTMLElement} target target element to link to
 * @param {boolean} center center the target element in the view
 * @param {boolean} smoothScroll use smooth scrolling
 * @returns {HTMLAnchorElement} the created link, containing the provided element as it's only child
 */
function encapsulateAsLink(elem, target, center = false, smoothScroll = false) {
    const link = document.createElement('a')

    const targetPage = target.closest('page')
    const id = targetPage.id || generateId()
    if (isPrint) {
        link.href = `#${id}`
        targetPage.id = id
    }
    else {
        elem.addEventListener('click', e => {
            if (e.altKey)
                return

            e.preventDefault()
            target.scrollIntoView({ behavior: smoothScroll ? 'smooth' : 'instant', block: center ? 'center' : 'start', inline: center ? 'center' : 'start' })
        })
    }

    elem.replaceWith(link)
    link.append(elem)

    return link
}

/**
 *
 * @param {HTMLElement} a first element
 * @param {HTMLElement} b second element
 * @param {boolean} center center the target element in the view
 * @param {boolean} smoothScroll use smooth scrolling
 * @returns {[HTMLAnchorElement, HTMLAnchorElement]} two links, in provided order, each containing as their only child the provided element
 */
function encapsulateAsBidirectionalLink(a, b, center = false, smoothScroll = false) {
    return [
        encapsulateAsLink(a, b, center, smoothScroll),
        encapsulateAsLink(b, a, center, smoothScroll)
    ]
}

/**
 * @type {HTMLElement[]}
 */
let refElements = []

/**
 *
 * @param {HTMLElement} element
 * @param {(refedElement: HTMLElement)=>string|HTMLElement} execute the return value replaces the ref-link-element, as in: refLinkElem.replaceWith(execute())
 * @returns {HTMLElement}
 */
function createRefLinkElement(element, execute) {
    const ref = document.createElement('ref-link-element')
    ref.refedElement = element
    ref.execute = () => {
        if (!ref.isConnected) {
            console.error('Disconnected ref-link-element:', ref, ref.refedElement)
            throw new Error('Ref-Link-Element is not connected to the document!')
        }

        if (!ref.refedElement?.isConnected) {
            console.error('Disconnected refedElement:', ref, ref.refedElement)
            throw new Error('Ref-Link-Element\'s referenced element is not connected to the document!')
        }

        ref.replaceWith(execute(element))
    }
    ref.index = refElements.length
    ref.toString = () => `<ref-link-element-index>${ref.index}</ref-link-element-index>`

    refElements.push(ref)
    return ref
}

/**
 * This Element will be replaced with a string-numeric number of the parent page, of the provided element
 * @param {HTMLElement} element
 * @returns {HTMLElement}
 */
function refPageNumber(element) {
    return createRefLinkElement(element, getPageNumber)

}

function handleRefLinkElements() {
    for (ref of document.querySelectorAll('ref-link-element-index')) {
        const index = parseInt(ref.textContent)
        if (!refElements[index])
            throw new Error('Ref-Link-Element-Index is invalid!')

        ref.replaceWith(refElements[index])
    }

    refElements.forEach(ref => ref.execute())
}

function popLastRefLinkElement() {
    refElements.pop()
}

/**
 *
 * @param {number} num
 * @param {number} radix default 10
 * @returns {number[]}
 */
function radixSplit(num, radix = 10) {
    const res = []
    do {
        num--
        res.unshift(num % radix)
    } while (num = Math.trunc(num / radix))

    return res
}

/**
 *
 * @param {number} num
 * @returns {string}
 */
function toRomanNumeral(num) {
    const lookup = {
        M: 1000,
        CM: 900,
        D: 500,
        CD: 400,
        C: 100,
        XC: 90,
        L: 50,
        XL: 40,
        X: 10,
        IX: 9,
        V: 5,
        IV: 4,
        I: 1
    }

    return Object.entries(lookup)
        .map(([roman, decimal]) => {
            const res = roman.repeat(Math.floor(num / decimal))
            num -= Math.floor(num / decimal) * decimal
            return res
        })
        .join('')
}

function handleTableOfContents() {
    if (document.querySelectorAll('table-of-contents').length > 1)
        throw new Error('Only one table-of-contents tag is allowed!')

    const table = document.querySelector('table-of-contents')

    if (table === null)
        return

    const showDepth = parseInt(table.getAttribute('show-depth') ?? '6') - 1

    if (Number.isNaN(showDepth))
        throw new Error('Table of contents has invalid show-depth attribute! Must be an integer Number!')

    if (showDepth < 1 || showDepth > 6)
        throw new Error('Table of contents has invalid show-depth attribute! Must be between 1 and 6!')

    const query = []
    for (let i = 1; i <= 6; i++)
        query.push(`h${i}`)
    const headings = Array.from(document.querySelectorAll(query.join(', ')))
        .filter(h => h.closest('header') === null && h.closest('footer') === null) // ignore headings in headers and footers

    const testElem = document.createElement('div')
    testElem.style.height = '100%'

    const pages = []

    const list = []

    /** @type {number[]} */
    const level = []

    let lastDepth = -1
    /** @type {HTMLElement | null} */
    let pageFooter = null
    let lastFooterBottom = -1

    let lastLoopWasNewPage = false

    const format = [1, 1, 1, 1, 1, 1]

    headings.forEach(function handleHeadingForEach(heading) {
        const depth = parseInt(heading.tagName.slice(1)) - 1

        if (heading.hasAttribute('format')) {
            let lastValid = ''

            const form = heading.getAttribute('format').split('.')

            if (form.length > 6 - depth)
                throw new Error(`Attribute format on 'h${depth + 1}' has too many subchapters "${form.join('.')}"! Maximum for 'h${depth + 1}' is ${6 - depth}!`)

            format.splice(0, undefined, ...format.map((cur, index) => {
                if (index < depth)
                    return cur

                let f = form[index - depth]

                if (f !== undefined)
                    lastValid = f
                else
                    f = lastValid

                if (f === '')
                    return cur
                else if (f === 'x' || f === 'X')
                    return 'x'
                else if (f === 'a' || f === 'A')
                    return f
                else if (f === 'i' || f === 'I')
                    return f
                else if (f === '1')
                    return 1
                else
                    throw new Error(`Invalid format attribute value '${f}' from "${form.join('.')}"!`)
            }))
        }

        if (heading.hasAttribute('reset')) {
            for (let i = depth; i < level.length; i++)
                level[i] = 0
        }

        if (format[depth] === 'x' || heading.hasAttribute('hidden') || heading.hasAttribute('skip')) {
            if (format[depth] === 'x' && !heading.hasAttribute('skip')) {
                heading.setAttribute('skip', '') // disables hover effect and makes it overall clear what's skipped
            }

            return null
        }

        if (defaults.h1side && depth === 0) {
            const page = heading.closest('page')
            if (!page.hasAttribute('right') &&
                !page.hasAttribute('left') &&
                !page.hasAttribute('check-right') &&
                !page.hasAttribute('check-left')
            ) {
                page.setAttribute(defaults.h1side, '')
            }
        }

        level.splice(depth + 1, level.length - (depth + 1)) // reset following levels

        for (let i = 0; i <= depth; i++) {
            level[i] ??= 0
            if (i === depth)
                level[i]++
        }

        if (lastDepth === -1) {
            pages.push(createPage(...[table.querySelector('header')?.cloneNode(true), testElem, table.querySelector('footer')?.cloneNode(true)].filter(Boolean)))
            if (pages.length === 1)
                table.replaceWith(pages[0])
            else
                pages[pages.length - 2].after(pages[pages.length - 1])

            pages[pages.length - 1].classList.add('table-of-contents')

            pageFooter = pages[pages.length - 1].querySelector('footer')
            lastFooterBottom = pages[pages.length - 1].getBoundingClientRect().bottom - pageFooter.getBoundingClientRect().bottom
        }

        for (; lastDepth < Math.min(depth, showDepth); lastDepth++) {
            list[lastDepth + 1] = document.createElement('ol')
            list[lastDepth + 1].setAttribute('level', lastDepth + 2)
            if (lastDepth === -1)
                testElem.replaceWith(list[lastDepth + 1])
            else
                list[lastDepth].append(list[lastDepth + 1])
        }
        lastDepth = Math.min(depth, showDepth)

        const span = document.createElement('span')
        span.className = 'topic-nr'
        span.innerText = level.map((x, i) => {
            if (format[i] === 'a' || format[i] === 'A') {
                return radixSplit(x, 26) // 26 => a-z
                    .map(x => String.fromCharCode(format[i].charCodeAt(0) + x))
                    .join('')
            }
            else if (format[i] === 'i') {
                return toRomanNumeral(x).toLowerCase()
            }
            else if (format[i] === 'I') {
                return toRomanNumeral(x).toUpperCase()
            }
            else if (format[i] === 1) {
                return x.toString()
            }
        }).filter(Boolean).join('.')


        let latestListItem = null

        if (depth <= showDepth) {
            const item = document.createElement('li')
            item.setAttribute('level', depth + 1)
            item.innerHTML += `${span.outerHTML} <span>${heading.textContent || '-- no title --'}</span> <span class="spacer">${'.'.repeat(200)}</span> <span>${refPageNumber(heading)}</span>`

            latestListItem = item

            list[depth].append(item)
        }
        else {
            latestListItem = list?.at(-1)?.lastElementChild ?? null
        }

        heading.prepend(span)

        const currentFooterBottom = pages[pages.length - 1].getBoundingClientRect().bottom - pageFooter.getBoundingClientRect().bottom

        if (lastFooterBottom !== currentFooterBottom) {
            if (lastLoopWasNewPage)
                throw new Error('Table of contents was unable to render because a single heading is too large to fit on one page!')

            span.remove()
            if (depth <= showDepth) {
                latestListItem.remove()
                popLastRefLinkElement()
            }
            level[depth]--
            lastDepth = -1
            lastLoopWasNewPage = true
            return handleHeadingForEach(heading) // a hack to redo current for-each loop iteration of same item, then continue as usual
        }

        if (latestListItem) {
            if (depth <= showDepth)
                encapsulateAsBidirectionalLink(latestListItem, heading)
            else
                encapsulateAsLink(heading, latestListItem)
        }

        lastFooterBottom = currentFooterBottom
        lastLoopWasNewPage = false

        if (depth > showDepth)
            return null
    })
}

function handleLeftRightPageMandate() {
    const pages = Array.from(document.querySelectorAll('page[left], page[right]'))
    pages.forEach(page => {
        const mustLeft = page.hasAttribute('left')
        const mustRight = page.hasAttribute('right')

        if (mustLeft && mustRight) {
            console.error('Page cannot have both left and right attributes!', page)
            throw new Error('Page cannot have both left and right attributes!')
        }

        const isRight = getPageNumber(page) % 2 !== 0
        const isLeft = !isRight

        if (mustLeft && !isLeft ||
            mustRight && !isRight
        ) {
            page.before(createEmptyPage())
        }
    })
}

/**
 * @returns {Node[]}
 */
function checkForInvalidNodesInBody() {
    const invalidNodes = Array.from(document.body.childNodes).filter(node => {
        if (
            node.nodeType === 8 ||
            (node.nodeType === 1 &&
                (
                    node.id === 'info-box' ||
                    validFinalBodyNodes.includes(node.nodeName) ||
                    node.style.display === 'none' ||
                    node.nodeName === 'DIV' && node?.classList?.contains('error')
                )
            )
        )
            return false

        if (node.textContent.trim() !== '')
            return true

        node.remove()
        return false
    })

    return invalidNodes
}

/**
 * Only starts checking after the table-of-contents, in hopes of reducing false-positives
 * @returns {HTMLElement[]} An array of paragraphs that are too short to be considered a standalone paragraph
 */
function checkForTooShortParagraphs() {
    let foundTOC = false
    return Array.from(document.querySelectorAll('p, page.table-of-contents')).filter(p => {
        if (p.classList.contains('table-of-contents'))
            foundTOC = true

        if (!foundTOC)
            return false

        const lines = Math.ceil(p.offsetHeight / parseInt(p.style.lineHeight || document.defaultView.getComputedStyle(p, null).getPropertyValue("line-height")))

        return lines < 3
    })
}

/**
 * @returns {{left: HTMLElement[], right: HTMLElement[]}} Two arrays of pages that are on the wrong left-right side of a double-sided book
 */
function checkForLeftRightPagePositionChecks() {
    const evenPages = Array.from(document.querySelectorAll('page[check-left]'))
    const oddPages = Array.from(document.querySelectorAll('page[check-right]'))

    return {
        left: evenPages.filter(page => getPageNumber(page) % 2 !== 0),
        right: oddPages.filter(page => getPageNumber(page) % 2 === 0)
    }
}

/**
 *
 * @returns {HTMLElement[]} An array of pages that have overflowing content
 */
function checkForVerticalPageOverflows() {
    return Array.from(document.querySelectorAll('page')).map((page, index) => {
        if (page.querySelector('footer') === null) {
            if (page.lastElementChild === null)
                return null

            const max = page.getBoundingClientRect().bottom - parseFloat(window.getComputedStyle(page, null).getPropertyValue('padding-bottom') || '0') || 0
            for (const child of page.children) {
                if (child.getBoundingClientRect().bottom >= max) {
                    console.log(page, 'should be at most:', max, 'but is:', child.getBoundingClientRect().bottom)
                    return page
                }
            }

            return null
        }

        const testPage = page.cloneNode(false)
        const testDiv = document.createElement('div')
        testDiv.style.height = '100%'

        if (page.querySelector('footer') !== null)
            testPage.append(testDiv, page.querySelector('footer').cloneNode(true))
        else
            testPage.append(page.querySelector('header').cloneNode(true), testDiv, page.querySelector('footer').cloneNode(true))

        page.before(testPage)

        const expected = testPage.lastElementChild.offsetTop
        const actual = page.querySelector('footer').offsetTop
        testPage.remove()

        if (actual !== expected) {
            console.log(page, 'should be:', expected, 'is:', actual)
            page.lastElementChild.classList.add('error')
            return page
        }

        return null
    }).filter(Boolean)
}

function checkForTableOfContentsHeadingOverflow() {
    const pages = Array.from(document.querySelectorAll('page.table-of-contents'))
    const pageSpans = pages.map(page => Array.from(page.querySelectorAll('li[level]>span:last-of-type')))
    const overflows = pageSpans.map(spans => {
        const offsets = spans.map(span => {
            const { left, width } = span.getBoundingClientRect()
            return left + width
        })

        const average = offsets.reduce((a, b) => a + b, 0) / offsets.length
        const max = average + 0.1

        return spans.map((span, index) => offsets[index] > max ? span.parentElement : null).filter(Boolean)
    })

    return overflows.flat(1)
}

// ----- quality of life document interaction handling -----

const zoomMin = 0.1
const zoomMax = 5
let pageZoom = 1

window.addEventListener('doc-ready', () => {
    if (isPrint)
        return

    document.getElementById('zoom-number').min = zoomMin
    document.getElementById('zoom-number').max = zoomMax
    document.getElementById('zoom-number').addEventListener('change', e => {
        setZoom(e.target.valueAsNumber)
    })
    
    document.getElementById('ai-check').addEventListener('click', async e=>{
      const btn = document.getElementById('ai-check')
      
      if(btn.hasAttribute('disabled'))
        return alert('AI check is already running!')
      btn.setAttribute('disabled','')
      
      try{
        const issues = new Map()
        
        for(const page of document.querySelectorAll('page')){
          const ps = Array.from(page.querySelectorAll('p')).join('\n\n')
          
          /** @type {GenerateResponse} */
          const res = await ollamaGenerate({
            model: 'gemma3:1b',
            prompt: ps,
            format:'json',
            system: `
            Your task is to analyze the provided paragraphs and report in a json ({"errors":['tover -> tower', 'houze -> house', 'I are cold -> I am cold']}) any spelling, grammar or otherwise linguistic mistakes you can find.
            `
          })
          
          console.log(res.response)
          
          const json = JSON.parse(res.response)
          if(json.length)
            issues.set(page,json)
        }
        
        for(const page in issues){
          const div = document.createElement('div')
          div.className='page-info'
          div.style.border='2px solid red'
          div.style.padding='1em'
          div.style.margin='1em'
          div.innerHTML = `
            <ul>
              ${issues.get(page).map(com=>`<li>${com}</li>`)}
            </ul>
            `
          page.appendChild(div)
        }
      }
      catch (err){
        alert('AI Check failed! See logs')
        console.error(err)
      }
      finally { 
        btn.removeAttribute('disabled')
      }
    })

    doubleSidedView = sessionStorage.getItem('double-sided') === 'true'
    document.body.classList.toggle('double-sided', doubleSidedView)
    document.body.classList.toggle('book', doubleSidedView)

    // capture scroll position before zoom alters it
    const scrollY = sessionStorage.getItem('scroll-y')
    const scrollX = sessionStorage.getItem('scroll-x')
    // reload at same zoom level
    const zoom = sessionStorage.getItem('zoom') ?? '1'
    if (zoom !== null)
        setZoom(parseFloat(zoom))

    // reload at same scroll position
    if (scrollY !== null || scrollX !== null) {
        window.scrollTo(scrollX ?? 0, scrollY ?? 0)
    }
})

window.addEventListener('scroll', e => {
    if (!docReady)
        return

    sessionStorage.setItem('scroll-y', window.scrollY)
    sessionStorage.setItem('scroll-x', window.scrollX)
})

let typingValue = ''
let typingTimeout = null

window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')
        return

    if (e.key === 'ArrowLeft' || (e.key === 'ArrowUp' && e.ctrlKey)) {
        e.preventDefault()
        if (doubleSidedView)
            window.scrollBy(0, -(document.querySelector('page:nth-of-type(3)').getBoundingClientRect().top - document.querySelector('page:nth-of-type(1)').getBoundingClientRect().top) * pageZoom)
        else
            window.scrollBy(0, -(document.querySelector('page:nth-of-type(2)').getBoundingClientRect().top - document.querySelector('page:nth-of-type(1)').getBoundingClientRect().top) * pageZoom)
    }
    else if (e.key === 'ArrowRight' || (e.key === 'ArrowDown' && e.ctrlKey)) {
        e.preventDefault()
        if (doubleSidedView)
            window.scrollBy(0, (document.querySelector('page:nth-of-type(3)').getBoundingClientRect().top - document.querySelector('page:nth-of-type(1)').getBoundingClientRect().top) * pageZoom)
        else
            window.scrollBy(0, (document.querySelector('page:nth-of-type(2)').getBoundingClientRect().top - document.querySelector('page:nth-of-type(1)').getBoundingClientRect().top) * pageZoom)
    }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault()
        window.scrollBy(0, pageZoom * (e.key === 'ArrowUp' ? -1 : 1) * document.querySelector('page:nth-of-type(2)').getBoundingClientRect().height / 5)
        // window.scrollBy({
        //     behavior: 'smooth',
        //     top: (e.key === 'ArrowUp' ? -1 : 1) * document.querySelector('page:nth-of-type(2)').getBoundingClientRect().height / 4
        // })
    }
    else if (e.key === 'D' && e.shiftKey) {
        e.preventDefault()
        const scrollY = window.scrollY
        doubleSidedView = !doubleSidedView
        document.body.classList.toggle('double-sided', doubleSidedView)
        document.body.classList.toggle('book', doubleSidedView)
        sessionStorage.setItem('double-sided', doubleSidedView)
        if (doubleSidedView)
            window.scrollTo(undefined, scrollY / 2)
        else
            window.scrollTo(undefined, scrollY * 2)
    }

    if (Number.isNaN(parseInt(e.key))) {
        typingValue = ''
        return
    }

    typingValue += e.key

    clearTimeout(typingTimeout ?? undefined)

    typingTimeout = setTimeout(() => {
        typingValue = ''
    }, 500)

    const numOfPageElements = document.querySelectorAll('page').length

    const pageCount = getPageNumber(document.querySelector('page:last-of-type'))

    const offset = numOfPageElements - pageCount

    document.querySelector(`page:nth-of-type(${parseInt(typingValue) > pageCount ? (pageCount + offset) : parseInt(typingValue) < 1 ? '1' : parseInt(typingValue) + offset})`)?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'start' })
})

/**
 *
 * @param {number} level 0.1 - 5
 */
function setZoom(level = 1) {
    if (!docReady)
        return

    const zoom = parseFloat(Math.max(zoomMin, Math.min(zoomMax, level)).toPrecision(2))

    /** @type {HTMLInputElement} */
    const number = document.getElementById('zoom-number')
    if (number.valueAsNumber !== zoom)
        number.valueAsNumber = zoom

    if (zoom === pageZoom)
        return

    const scrollPercent = window.scrollY / document.body.scrollHeight

    document.querySelectorAll('page').forEach(page => page.style.zoom = zoom)

    window.scrollTo(undefined, scrollPercent * document.body.scrollHeight)

    pageZoom = zoom
    sessionStorage.setItem('zoom', pageZoom)
}

window.addEventListener('wheel', e => {
    if (e.ctrlKey) {
        e.preventDefault()

        setZoom(pageZoom - e.deltaY / 1e3)
    }
    else if (e.altKey) {
        e.preventDefault()

        window.scrollBy({
            top: e.deltaY * 5,
            behavior: 'instant'
        })
    }
}, { passive: false })