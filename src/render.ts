import * as fs from 'fs'
import { Server } from 'http'
import * as mime from 'mime'
import path, { join } from 'path'
import * as puppeteer from 'puppeteer-core'
import * as pb from '@puppeteer/browsers'
import { handleHTML } from '../root-folder/service-worker'
import { ChildProcess, execSync, spawn } from 'child_process'

let subOllama: null | ChildProcess = null

let installedBrowser: pb.InstalledBrowser | null = null

export async function hasBrowser(pbCache: string): Promise<boolean> {
    const list = await pb.getInstalledBrowsers({ cacheDir: pbCache })
    const installed = list.find(b => b.browser === pb.Browser.CHROME)

    if (installed) {
        installedBrowser = installed
        return true
    }
    else {
        return false
    }
}

export async function getBrowser(pbCache: string, progress: (downloadedBytes: number, totalBytes: number) => void): Promise<boolean | string> {
    if (await hasBrowser(pbCache))
        return true

    console.log('Chrome not found, will install it...')
    const platform = pb.detectBrowserPlatform()
    if (!platform) {
        console.error('pb.detectBrowserPlatform() returned null!')
        return 'Could not detect the operating system!'
    }
    const buildId = await pb.resolveBuildId(pb.Browser.CHROME, platform, '140')

    const installed = await pb.install({
        browser: pb.Browser.CHROME,
        cacheDir: pbCache,
        buildId: buildId,
        downloadProgressCallback: progress
    })

    console.log('Successfully installed Chrome Browser!')

    installedBrowser = installed
    return true
}

export async function openBrowserPreview(url: string): Promise<puppeteer.Browser> {
    if (!installedBrowser)
        throw new Error('Couldn\'t open Browser Preview, please run getBrowser() first!')

    console.log(`Opening Chrome at (${url})`)
    const browser = await puppeteer.launch({
        headless: false,
        timeout: 300_000,
        enableExtensions: false,
        defaultViewport: null,
        executablePath: installedBrowser.executablePath,
        args: [
            `--app=${url}`,
            '--disable-session-crashed-bubble',
            '--disable-infobars',
        ],
        ignoreDefaultArgs: ['--enable-automation'],
    })
    
    if(!subOllama){
      if(execSync('which ollama').toString().startsWith('/')){
        subOllama = spawn('ollama serve',{windowsHide:true, shell:true, detached:false, stdio:'ignore'})
      }
      else{
        console.warn('ollama is not installed on the system!')
      }
    }
    // const page = (await browser.pages())?.[0] ?? await browser.newPage()
    // page.setDefaultTimeout(300_000)
    // page.setDefaultNavigationTimeout(300_000)
    // page.bringToFront()

    // await page.goto(url)

    console.log('Successfully opened requested URL!')

    return browser
}

process.on('SIGINT',()=>subOllama?.kill())
process.on('SIGTERM',()=>subOllama?.kill())

export async function renderPDF(rootDirPath: string, doubleSided: boolean = false, manualPrint: boolean = false, progressCallback?: (finished: 'start' | 'load' | 'render' | 'export', cancel: () => Promise<void>) => void) {
    if (!installedBrowser)
        throw new Error('Couldn\'t open Browser Preview, please run getBrowser() first!')

    const PORT = 3751
    const server = new Server((req, res) => {
        const url = new URL(req.url ?? '', `http://localhost:${PORT}`)

        if (!url.pathname.includes('..') && !url.pathname.includes('@')) {
            const filePath = path.join(rootDirPath, decodeURIComponent(url.pathname))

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
        const downloadDir = join(rootDirPath, 'output')
        console.log('starting chrome...')
        browser = await puppeteer.launch({
            headless: !manualPrint,
            timeout: 300_000,
            enableExtensions: false,
            executablePath: installedBrowser.executablePath,
            downloadBehavior: {
                policy: 'allow',
                downloadPath: downloadDir
            },
            args: [
                '--start-maximized'
            ]
        })

        const page = (await browser.pages())?.[0] ?? await browser.newPage()
        page.setDefaultTimeout(300_000)
        page.setDefaultNavigationTimeout(300_000)
        page.bringToFront()

        await page.goto(`http://localhost:${PORT}/.deifa/index.html?no-service-worker` + (doubleSided ? '&double-sided' : ''))

        progressCallback?.('load', abortExport)

        const result: string | string[] = await page.evaluate<any, any>(`new Promise(resolve=>{let resolved=false;
            window.addEventListener('doc-ready', e => {if(resolved)return;resolved=true;resolve(document.title)});
            window.addEventListener('doc-error', e => {if(resolved)return;resolved=true;resolve(e.detail || ['UNKNOWN ERROR OCCURRED'])})
        })`)

        console.log('result:', result)

        if (manualPrint) {
            console.log('manual test mode, close browser to exit')
            return new Promise((resolve) => {
                browser.once('disconnected', () => {
                    resolve(cancelled ? -1 : 0)
                })
            })
        }

        if (typeof result !== 'string')
            throw new Error(result.join('\n'))

        progressCallback?.('render', abortExport)

        fs.rmSync(downloadDir, { force: true, recursive: true })
        fs.mkdirSync(downloadDir, { recursive: true })
        const fileName = result + '.pdf'
        const filePath = path.join(downloadDir, fileName)

        await page.pdf({
            displayHeaderFooter: false,
            format: 'A4',
            landscape: false,
            margin: {
                top: 0,
                bottom: 0,
                left: 0,
                right: 0
            },
            printBackground: true,
            outline: false,
            path: filePath,
            timeout: 300_000,
            waitForFonts: true,
            tagged: false,
            omitBackground: false,
        })

        console.log('done')

        progressCallback?.('export', abortExport)

        server.close()
        server.closeAllConnections()
        await browser?.close()

        return cancelled ? -1 : filePath
    } catch (error) {
        if (cancelled)
            return -1

        console.error(error)

        server.close()
        server.closeAllConnections()

        await browser?.close()

        if (error instanceof Error)
            return error
        else
            return new Error(String(error))
    }
}