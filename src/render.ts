import * as fs from 'fs'
import { Server } from 'http'
import * as mime from 'mime'
import path, { join } from 'path'
import * as puppeteer from 'puppeteer'
import { handleHTML } from '../root-folder/service-worker'

export async function openBrowserPreview(url: string): Promise<puppeteer.Browser> {
    console.log(`Opening Chromium at (${url})`)
    const browser = await puppeteer.launch({
        headless: false,
        timeout: 60000,
        enableExtensions: false,
        args: [
            '--start-maximized'
        ]
    })

    const page = (await browser.pages())?.[0] ?? await browser.newPage()
    page.setDefaultTimeout(60000)
    page.setDefaultNavigationTimeout(60000)

    await page.goto(url)

    console.log('Successfully opened requested URL!')

    return browser
}

// dot-separated keys with any values, similar usage to ChromeDriver.Options.setUserPreferences
function configureChromiumPreferences(dataDir: string, preferences: Record<string, any>, clearDir: boolean = true) {
    if (clearDir)
        fs.rmSync(dataDir, { force: true, recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })

    const res: any = {}

    for (const key in preferences) {
        const parts = key.split('.')
        let temp = res
        for (const p of parts.slice(0, -1))
            temp = temp[p] ??= {}

        temp[parts.at(-1)!] = preferences[key]
    }

    fs.writeFileSync(join(dataDir, 'Preferences'), JSON.stringify(res))
}

export async function renderPDF(rootDirPath: string, doubleSided: boolean = false, manualPrint: boolean = false, progressCallback?: (finished: 'start' | 'load' | 'render' | 'export', cancel: () => Promise<void>) => void) {
    const PORT = 3751
    const server = new Server((req, res) => {
        const url = new URL(req.url ?? '', `http://localhost:${PORT}`)

        if (!url.pathname.includes('..') && !url.pathname.includes('@')) {
            const filePath = path.join(rootDirPath, decodeURIComponent(url.pathname))

            console.log('filePath:', filePath)

            if (!fs.existsSync(filePath)) {
                res
                    .writeHead(404, {
                        'Content-Type': 'text/plain'
                    })
                    .end('Requested file was not found!')
            }
            else {
                fs.readFile(filePath, (err, data) => {
                    if (!err) {
                        res
                            .writeHead(200, {
                                'Content-Type': mime.getType(filePath) ?? 'text/plain'
                            })
                            .end(filePath.endsWith('.html') ? handleHTML(data.toString()) : data)
                    }
                    else {
                        res
                            .writeHead(500, {
                                'Content-Type': 'text/plain'
                            })
                            .end('Failed to read requested file')
                    }
                })
            }
        }
        else {
            res
                .writeHead(403, `403\nPath Not Allowed (${url.pathname})`, {
                    'Content-Type': 'text/plain'
                })
                .end()
        }
    })


    await new Promise<void>(resolve => {
        server.listen(PORT, () => {
            console.log('server started')
            resolve()
        })
    })

    let browser!: puppeteer.Browser

    let cancelled: boolean = false

    async function abortExport() {
        cancelled = true

        server.close()
        server.closeAllConnections()

        await browser?.close()
    }

    progressCallback?.('start', abortExport)

    try {
        const chromiumDataDir = join(rootDirPath, '.deifa', '.chromium')
        const downloadDir = join(rootDirPath, 'output')
        configureChromiumPreferences(chromiumDataDir, {
            // 'download.default_directory': downloadDir,
            // 'selectfile.last_directory': downloadDir,
            // 'savefile.default_directory': downloadDir,
            // 'download.prompt_for_download': false,
            'safebrowsing.enabled': false,
            'safebrowsing.disable_download_protection': true,
            'profile.default_content_setting_values.automatic_downloads': 1,
            'printing.print_preview_sticky_settings.appState': "{\"version\":2,\"recentDestinations\":[{\"id\":\"Save as PDF\",\"origin\":\"local\",\"capabilities\":{\"printer\":{\"color\":{\"option\":[{\"is_default\":true,\"type\":\"STANDARD_COLOR\",\"vendor_id\":\"2\"}]},\"dpi\":{\"option\":[{\"horizontal_dpi\":600,\"is_default\":true,\"vertical_dpi\":600}]},\"media_size\":{\"option\":[{\"height_microns\":297000,\"imageable_area_bottom_microns\":0,\"imageable_area_left_microns\":0,\"imageable_area_right_microns\":210000,\"imageable_area_top_microns\":297000,\"name\":\"ISO_A4\",\"width_microns\":210000,\"custom_display_name\":\"A4\",\"is_default\":true}]},\"page_orientation\":{\"option\":[{\"type\":\"PORTRAIT\",\"is_default\":true}]}},\"version\":\"1.0\"},\"displayName\":\"Save as PDF\",\"extensionId\":\"\",\"extensionName\":\"\",\"icon\":\"cr:insert-drive-file\"}],\"isCollateEnabled\":true,\"isColorEnabled\":true,\"isCssBackgroundEnabled\":true,\"customMargins\":{},\"dpi\":{\"horizontal_dpi\":600,\"is_default\":true,\"vertical_dpi\":600},\"isDuplexEnabled\":true,\"isHeaderFooterEnabled\":false,\"isLandscapeEnabled\":false,\"marginsType\":1,\"mediaSize\":{\"height_microns\":297000,\"imageable_area_bottom_microns\":0,\"imageable_area_left_microns\":0,\"imageable_area_right_microns\":210000,\"imageable_area_top_microns\":297000,\"is_default\":true,\"name\":\"ISO_A4\",\"width_microns\":210000,\"custom_display_name\":\"A4\"},\"scaling\":\"100\",\"scalingType\":0,\"scalingTypePdf\":0}"
        }, true)
        console.log('starting chromium...')
        browser = await puppeteer.launch({
            headless: false,
            timeout: 60000,
            enableExtensions: false,
            userDataDir: chromiumDataDir,
            downloadBehavior: {
                policy: 'allow',
                downloadPath: downloadDir
            },
            args: [
                '--kiosk-printing',
                '--no-pdf-header-footer',
                '--start-maximized'
            ]
        })

        const page = (await browser.pages())?.[0] ?? await browser.newPage()
        page.setDefaultTimeout(60000)
        page.setDefaultNavigationTimeout(60000)

        await page.goto(`http://localhost:${PORT}/.deifa/index.html?no-service-worker` + (doubleSided ? '&book-print' : ''))

        progressCallback?.('load', abortExport)

        if (manualPrint) {
            console.log('manual test mode, use Ctrl+C to exit')
            return cancelled ? -1 : 0
        }

        const result: string | string[] = await page.evaluate<any, any>(`new Promise(resolve=>{let resolved=false;
            window.addEventListener('doc-ready', e => {if(resolved)return;resolved=true;resolve(document.title)});
            window.addEventListener('doc-error', e => {if(resolved)return;resolved=true;resolve(e.detail || ['UNKNOWN ERROR OCCURRED'])})
        })`)

        console.log('result:', result)

        progressCallback?.('render', abortExport)

        if (typeof result !== 'string')
            throw new Error(result.join('\n'))

        fs.rmSync(downloadDir, { force: true, recursive: true })
        fs.mkdirSync(downloadDir, { recursive: true })
        const fileName = result + '.pdf'
        const filePath = path.join(downloadDir, fileName)

        let mTimeOrig = 0

        if (fs.existsSync(filePath))
            mTimeOrig = fs.statSync(filePath).mtimeMs

        page.evaluate('window.print();')

        await new Promise<void>((resolve) => {
            fs.watchFile(filePath, async (curr, prev) => {
                if (curr.mtimeMs !== mTimeOrig) {
                    console.log('done')

                    fs.unwatchFile(filePath)

                    server.close()
                    server.closeAllConnections()
                    await browser?.close()

                    resolve()
                }
            })
        })

        progressCallback?.('export', abortExport)

        return cancelled ? -1 : 0
    } catch (error) {
        if (cancelled)
            return -1

        console.error(error)

        server.close()
        server.closeAllConnections()

        await browser?.close()

        return error
    }
}