import * as fs from 'fs'
import { Server } from 'http'
import * as mime from 'mime'
import path from 'path'
import { Builder, WebDriver } from "selenium-webdriver"
import { Options } from 'selenium-webdriver/chrome'
import { handleHTML } from '../root-folder/service-worker'

export async function renderPDF(doubleSided: boolean = false, manualPrint: boolean = false) {
    const server = new Server((req, res) => {
        const url = new URL(req.url ?? '', 'http://localhost:3751')

        if (!url.pathname.includes('..') && !url.pathname.includes('@')) {
            const filePath = path.join(__dirname, decodeURIComponent(url.pathname))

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

    server.listen(3751, () => {
        console.log('server started')
    });

    let driver!: WebDriver
    try {
        console.log('start')
        const options = new Options()
        options.addArguments('--kiosk-printing', '--no-pdf-header-footer')
        options.setUserPreferences({
            'download.default_directory': path.join(__dirname, 'download'),
            'selectfile.last_directory': path.join(__dirname, 'download'),
            'savefile.default_directory': path.join(__dirname, 'download'),
            'download.prompt_for_download': false,
            'safebrowsing.enabled': false,
            'safebrowsing.disable_download_protection': true,
            'profile.default_content_setting_values.automatic_downloads': 1,
            'printing.print_preview_sticky_settings.appState': "{\"version\":2,\"recentDestinations\":[{\"id\":\"Save as PDF\",\"origin\":\"local\",\"capabilities\":{\"printer\":{\"color\":{\"option\":[{\"is_default\":true,\"type\":\"STANDARD_COLOR\",\"vendor_id\":\"2\"}]},\"dpi\":{\"option\":[{\"horizontal_dpi\":600,\"is_default\":true,\"vertical_dpi\":600}]},\"media_size\":{\"option\":[{\"height_microns\":297000,\"imageable_area_bottom_microns\":0,\"imageable_area_left_microns\":0,\"imageable_area_right_microns\":210000,\"imageable_area_top_microns\":297000,\"name\":\"ISO_A4\",\"width_microns\":210000,\"custom_display_name\":\"A4\",\"is_default\":true}]},\"page_orientation\":{\"option\":[{\"type\":\"PORTRAIT\",\"is_default\":true}]}},\"version\":\"1.0\"},\"displayName\":\"Save as PDF\",\"extensionId\":\"\",\"extensionName\":\"\",\"icon\":\"cr:insert-drive-file\"}],\"isCollateEnabled\":true,\"isColorEnabled\":true,\"isCssBackgroundEnabled\":true,\"customMargins\":{},\"dpi\":{\"horizontal_dpi\":600,\"is_default\":true,\"vertical_dpi\":600},\"isDuplexEnabled\":true,\"isHeaderFooterEnabled\":false,\"isLandscapeEnabled\":false,\"marginsType\":1,\"mediaSize\":{\"height_microns\":297000,\"imageable_area_bottom_microns\":0,\"imageable_area_left_microns\":0,\"imageable_area_right_microns\":210000,\"imageable_area_top_microns\":297000,\"is_default\":true,\"name\":\"ISO_A4\",\"width_microns\":210000,\"custom_display_name\":\"A4\"},\"scaling\":\"100\",\"scalingType\":0,\"scalingTypePdf\":0}"
        })
        console.log('starting chrome...')
        driver = await new Builder().forBrowser('chrome').setChromeOptions(options).build()

        await driver.manage().setTimeouts({
            implicit: 10000,
            pageLoad: 60000,
            script: 60000
        })

        if (fs.existsSync(path.join(__dirname, 'download')))
            fs.rmSync(path.join(__dirname, 'download'), { recursive: true })

        fs.mkdirSync(path.join(__dirname, 'download'))

        await driver.get('http://localhost:3751/doc.html?no-service-worker' + (doubleSided ? '&book-print' : ''))

        if (manualPrint) {
            console.log('manual test mode, use Ctrl+C to exit')
            return 0
        }

        const result: string | string[] = await driver.executeAsyncScript(`let resolved=false;
            window.addEventListener('doc-ready', e => {if(resolved)return;resolved=true;arguments[arguments.length - 1](document.title)});
            window.addEventListener('doc-error', e => {if(resolved)return;resolved=true;arguments[arguments.length - 1](e.detail || ['UNKNOWN ERROR OCCURRED'])})`)

        console.log('result:', result)

        if (typeof result !== 'string')
            throw new Error(result.join('\n'))

        const fileName = result + '.pdf'
        const filePath = path.join(__dirname, 'download', fileName)

        let mTimeOrig = 0

        if (fs.existsSync(filePath))
            mTimeOrig = fs.statSync(filePath).mtimeMs

        driver.executeScript('window.print();')

        await new Promise<void>((resolve) => {
            fs.watchFile(filePath, (curr, prev) => {
                if (curr.mtimeMs !== mTimeOrig) {
                    console.log('done')

                    fs.unwatchFile(filePath)

                    server.close()
                    server.closeAllConnections()
                    driver?.quit()

                    resolve()
                }
            })
        })

        return 0
    } catch (error) {
        console.error(error)

        server.close()
        server.closeAllConnections()

        await driver?.quit()

        return error
    }
}